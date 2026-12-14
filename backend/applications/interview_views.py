from decimal import Decimal
from datetime import timedelta

from django.conf import settings
from django.db import transaction
from django.utils import timezone
from rest_framework import generics, serializers, status
from rest_framework.response import Response
from rest_framework.views import APIView

from audit.services import write_audit
from core.permissions import IsCandidate
from .ai import get_ai_provider, get_speech_provider
from .assessment import QUESTION_COUNT, assessment_questions
from .models import IntegrityEvent, Interview, InterviewEvaluation, InterviewQuestion, InterviewResponse
from .serializers import IntegrityEventCreateSerializer, IntegrityEventSerializer, InterviewQuestionSerializer, InterviewResponseSubmitSerializer, InterviewSessionSerializer
from notifications.email import send_application_update, send_interview_update


AI_SCREENING_DURATION = timedelta(minutes=10)


def screening_time_expired(interview, now=None):
    if interview.interview_type != Interview.Type.AI_SCREENING or not interview.started_at:
        return False
    return interview.started_at + AI_SCREENING_DURATION <= (now or timezone.now())


def candidate_interviews(user):
    return Interview.objects.filter(application__candidate__user=user).select_related("application__candidate", "application__job").prefetch_related("questions__response", "responses", "integrity_events")


def interview_context(interview):
    job, candidate = interview.application.job, interview.application.candidate
    return {
        "job": {"title": job.title, "description": job.description, "responsibilities": job.responsibilities, "required_skills": job.required_skills, "preferred_skills": job.preferred_skills, "qualifications": job.qualifications, "experience": [job.minimum_experience, job.maximum_experience]},
        "candidate": {"skills": candidate.skills, "experience": candidate.experience, "education": candidate.education, "summary": candidate.professional_summary, "resume": candidate.resume_metadata},
    }


def finalize_interview(interview, actor):
    """Build the recruiter-facing result. AI output remains advisory and requires human review."""
    responses = list(interview.responses.all())
    events = list(interview.integrity_events.values("event_type", "severity", "occurred_at"))
    scored_responses = [item for item in responses if not item.evaluation.get("screening_gate")]
    response_data = [{"question": item.question, "answer": item.transcript, "score": item.score, "evaluation": item.evaluation} for item in scored_responses]
    summary = get_ai_provider().summarize_interview(responses=response_data, integrity_events=events)
    avg = lambda key: round(sum(float(item.evaluation.get(key, 0)) for item in scored_responses) / len(scored_responses), 2) if scored_responses else 0
    InterviewEvaluation.objects.update_or_create(
        interview=interview,
        defaults={
            "technical_score": avg("technical_score"),
            "communication_score": avg("communication_score"),
            "relevance_score": avg("relevance_score"),
            "overall_score": summary["overall_score"],
            "integrity_summary": {"event_count": len(events), "signals_are_not_proof": True},
            "structured_result": summary,
        },
    )
    interview.final_result = {**interview.final_result, **summary, "requires_human_review": True}
    interview.transition_to(Interview.Status.COMPLETED)
    application = interview.application
    if application.current_status == application.Status.AI_INTERVIEW_IN_PROGRESS:
        application.transition_to(application.Status.AI_INTERVIEW_COMPLETED, actor, "Candidate completed the first-round AI pre-screening; recruiter review is required.")
        send_application_update(
            application=application,
            status_label=application.get_current_status_display(),
            reason="Your AI pre-screening was submitted for recruiter review.",
        )
    write_audit(actor=actor, action="INTERVIEW_COMPLETED", entity="Interview", entity_id=interview.public_id, metadata={"requires_human_review": True})
    send_interview_update(interview=interview)


class CandidateInterviewSessionView(generics.RetrieveAPIView):
    serializer_class = InterviewSessionSerializer
    permission_classes = [IsCandidate]
    lookup_field = "public_id"
    lookup_url_kwarg = "interview_id"
    def get_queryset(self):
        return candidate_interviews(self.request.user)


class CandidateInterviewStartView(APIView):
    permission_classes = [IsCandidate]
    throttle_scope = "interview"

    def post(self, request, interview_id):
        with transaction.atomic():
            interview = generics.get_object_or_404(candidate_interviews(request.user).select_for_update(), public_id=interview_id)
            is_assessment = interview.interview_type == Interview.Type.ONLINE_ASSESSMENT
            if interview.expires_at and interview.expires_at <= timezone.now():
                if interview.status in {Interview.Status.CREATED, Interview.Status.SCHEDULED, Interview.Status.READY} or (is_assessment and interview.status == Interview.Status.IN_PROGRESS):
                    interview.status = Interview.Status.EXPIRED
                    interview.save(update_fields=("status", "updated_at"))
                return Response({"detail": "This interview has expired."}, status=status.HTTP_410_GONE)
            if (
                interview.interview_type != Interview.Type.AI_SCREENING
                and interview.scheduled_at
                and interview.scheduled_at > timezone.now()
            ):
                return Response(
                    {"detail": f"This interview is scheduled for {interview.scheduled_at.isoformat()}."},
                    status=status.HTTP_409_CONFLICT,
                )
            if interview.status == Interview.Status.SCHEDULED:
                interview.transition_to(Interview.Status.READY)
            if interview.status == Interview.Status.CREATED:
                interview.transition_to(Interview.Status.READY)
            if interview.status == Interview.Status.READY:
                if request.data.get("consent") is not True:
                    raise serializers.ValidationError({"consent": "Confirm the instructions before starting."})
                if is_assessment:
                    if not interview.questions.exists():
                        InterviewQuestion.objects.bulk_create(assessment_questions(interview))
                        interview._prefetched_objects_cache = {}
                    interview.transition_to(Interview.Status.IN_PROGRESS)
                    write_audit(actor=request.user, action="ASSESSMENT_STARTED", entity="Interview", entity_id=interview.public_id)
                    return Response(InterviewSessionSerializer(interview).data)
                config = {**settings.AI_INTERVIEW_DEFAULTS, **interview.configuration}
                if interview.interview_type == Interview.Type.AI_SCREENING:
                    config.update({"duration_minutes": 10, "camera_required": True})
                if not interview.questions.exists():
                    if interview.interview_type == Interview.Type.AI_SCREENING:
                        config["branching_pre_screen"] = True
                        InterviewQuestion.objects.create(
                            interview=interview,
                            sequence=1,
                            question=f"Do you have previous work experience in the {interview.application.job.title} role you applied for?",
                            category=InterviewQuestion.Category.EXPERIENCE,
                            difficulty="EASY",
                            metadata={"answer_type": "choice", "screening_gate": "role_experience", "options": [{"value": "YES", "label": "Yes"}, {"value": "NO", "label": "No"}]},
                        )
                    else:
                        context = interview_context(interview)
                        questions = get_ai_provider().generate_questions(job=context["job"], candidate=context["candidate"], configuration=config)
                        InterviewQuestion.objects.bulk_create([InterviewQuestion(interview=interview, sequence=index + 1, **question) for index, question in enumerate(questions[:config["maximum_questions"]])])
                    interview._prefetched_objects_cache = {}
                interview.configuration = config
                interview.transition_to(Interview.Status.IN_PROGRESS)
                application = interview.application
                if application.current_status == application.Status.AI_INTERVIEW_INVITED:
                    application.transition_to(application.Status.AI_INTERVIEW_IN_PROGRESS, request.user, "Candidate started the first-round AI pre-screening.")
                    send_application_update(
                        application=application,
                        status_label=application.get_current_status_display(),
                        reason="Your scheduled AI pre-screening has started.",
                    )
                write_audit(actor=request.user, action="INTERVIEW_STARTED", entity="Interview", entity_id=interview.public_id, metadata={"ai_screening_consent": True, "round": config.get("round", 1)})
                send_interview_update(interview=interview)
            elif interview.status != Interview.Status.IN_PROGRESS:
                return Response({"detail": f"Interview cannot start from {interview.status}."}, status=status.HTTP_409_CONFLICT)
        return Response(InterviewSessionSerializer(interview).data)


class CandidateInterviewResponseView(APIView):
    permission_classes = [IsCandidate]
    throttle_scope = "interview"

    def post(self, request, interview_id):
        submitted = InterviewResponseSubmitSerializer(data=request.data)
        submitted.is_valid(raise_exception=True)
        with transaction.atomic():
            interview = generics.get_object_or_404(candidate_interviews(request.user).select_for_update(), public_id=interview_id)
            if interview.status != Interview.Status.IN_PROGRESS:
                return Response({"detail": "Interview is not in progress."}, status=status.HTTP_409_CONFLICT)
            if screening_time_expired(interview):
                return Response({"detail": "The 10-minute pre-screen time limit has ended."}, status=status.HTTP_410_GONE)
            question = generics.get_object_or_404(InterviewQuestion.objects.filter(interview=interview), id=submitted.validated_data["question_id"])
            if InterviewResponse.objects.filter(question_record=question).exists():
                return Response({"detail": "This question was already answered."}, status=status.HTTP_409_CONFLICT)
            if interview.interview_type == Interview.Type.ONLINE_ASSESSMENT:
                if interview.expires_at and interview.expires_at <= timezone.now():
                    return Response({"detail": "The assessment window has closed."}, status=status.HTTP_410_GONE)
                response = InterviewResponse.objects.create(
                    interview=interview, question_record=question, question=question.question,
                    transcript=submitted.validated_data["transcript"],
                )
                next_question = interview.questions.filter(response__isnull=True).first()
                return Response({
                    "response_id": response.id,
                    "evaluation_recorded": False,
                    "next_question": InterviewQuestionSerializer(next_question).data if next_question else None,
                }, status=status.HTTP_201_CREATED)
            transcript = get_speech_provider().transcribe({"transcript": submitted.validated_data["transcript"]})
            if not transcript:
                raise serializers.ValidationError({"transcript": "A transcript is required."})
            context = interview_context(interview)
            gate = question.metadata.get("screening_gate") if interview.configuration.get("branching_pre_screen") else None
            if gate:
                choices = {str(item["value"]): str(item["label"]) for item in question.metadata.get("options", []) if isinstance(item, dict) and item.get("value") and item.get("label")}
                selection = transcript.strip().upper().replace(" ", "_")
                if selection not in choices:
                    raise serializers.ValidationError({"transcript": "Select one of the interview options."})
                transcript = choices[selection]
                result = None
                evaluation = {"screening_gate": True, "branch": gate, "selection": selection, "requires_human_review": True}
                competency_signals = {"screening_branch": selection}
                score = None
            else:
                result = get_ai_provider().evaluate_answer(question=question.question, transcript=transcript, context=context)
                evaluation = result.evaluation
                competency_signals = result.competency_signals
                score = Decimal(str(result.evaluation.get("answer_quality_score", 0)))
            response = InterviewResponse.objects.create(interview=interview, question_record=question, question=question.question, transcript=transcript, evaluation=evaluation, competency_signals=competency_signals, score=score)
            config = interview.configuration
            question_count = interview.questions.count()
            substantive_question_count = sum(
                1 for item in interview.questions.all()
                if not item.metadata.get("screening_gate")
            )
            if gate == "role_experience":
                if evaluation["selection"] == "NO":
                    InterviewQuestion.objects.create(
                        interview=interview,
                        sequence=question_count + 1,
                        question="Which best describes your background?",
                        category=InterviewQuestion.Category.EXPERIENCE,
                        difficulty="EASY",
                        metadata={"answer_type": "choice", "screening_gate": "experience_path", "options": [{"value": "FRESHER", "label": "I am a fresher"}, {"value": "OTHER_FIELD", "label": "I have experience in another field"}]},
                    )
                else:
                    branch = "ROLE_EXPERIENCED"
                    remaining = max(0, int(config.get("maximum_questions", 5)) - substantive_question_count)
                    if remaining:
                        questions = get_ai_provider().generate_questions(job=context["job"], candidate=context["candidate"], configuration={**config, "screening_path": branch, "maximum_questions": remaining})
                        InterviewQuestion.objects.bulk_create([InterviewQuestion(interview=interview, sequence=question_count + index + 1, **{**question_data, "metadata": {**question_data.get("metadata", {}), "screening_path": branch}}) for index, question_data in enumerate(questions[:remaining])])
            elif gate == "experience_path":
                branch = evaluation["selection"]
                remaining = max(0, int(config.get("maximum_questions", 5)) - substantive_question_count)
                if remaining:
                    questions = get_ai_provider().generate_questions(job=context["job"], candidate=context["candidate"], configuration={**config, "screening_path": branch, "maximum_questions": remaining})
                    InterviewQuestion.objects.bulk_create([InterviewQuestion(interview=interview, sequence=question_count + index + 1, **{**question_data, "metadata": {**question_data.get("metadata", {}), "screening_path": branch}}) for index, question_data in enumerate(questions[:remaining])])
            elif not gate and substantive_question_count < config.get("maximum_questions", 5):
                follow_up = get_ai_provider().generate_follow_up(question=question.question, transcript=transcript, evaluation=result.evaluation, context=context)
                if follow_up:
                    InterviewQuestion.objects.create(interview=interview, sequence=question_count + 1, **follow_up)
        return Response({"response_id": response.id, "evaluation_recorded": True, "next_question": InterviewQuestionSerializer(interview.questions.filter(response__isnull=True).first()).data if interview.questions.filter(response__isnull=True).exists() else None}, status=status.HTTP_201_CREATED)


class CandidateInterviewIntegrityView(APIView):
    permission_classes = [IsCandidate]
    throttle_scope = "interview_events"

    def post(self, request, interview_id):
        interview = generics.get_object_or_404(candidate_interviews(request.user), public_id=interview_id)
        if interview.status != Interview.Status.IN_PROGRESS:
            return Response({"detail": "Integrity events are accepted only during an active interview."}, status=status.HTTP_409_CONFLICT)
        serializer = IntegrityEventCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        event = IntegrityEvent.objects.create(interview=interview, **serializer.validated_data)
        return Response(IntegrityEventSerializer(event).data, status=status.HTTP_201_CREATED)


class CandidateInterviewCompleteView(APIView):
    permission_classes = [IsCandidate]

    def post(self, request, interview_id):
        with transaction.atomic():
            interview = generics.get_object_or_404(candidate_interviews(request.user).select_for_update(), public_id=interview_id)
            if interview.status == Interview.Status.COMPLETED:
                return Response(InterviewSessionSerializer(interview).data)
            if interview.status != Interview.Status.IN_PROGRESS:
                return Response({"detail": "Interview is not in progress."}, status=status.HTTP_409_CONFLICT)
            if interview.interview_type == Interview.Type.ONLINE_ASSESSMENT:
                if interview.expires_at and interview.expires_at <= timezone.now():
                    return Response({"detail": "The assessment window has closed."}, status=status.HTTP_410_GONE)
                if interview.responses.count() != QUESTION_COUNT:
                    return Response({"detail": f"Answer all {QUESTION_COUNT} questions before submitting."}, status=status.HTTP_409_CONFLICT)
                interview.final_result = {"requires_human_review": True, "answers_submitted": QUESTION_COUNT}
                interview.transition_to(Interview.Status.COMPLETED)
                write_audit(actor=request.user, action="ASSESSMENT_COMPLETED", entity="Interview", entity_id=interview.public_id)
                return Response(InterviewSessionSerializer(interview).data)
            time_expired = screening_time_expired(interview)
            responses = list(interview.responses.all())
            scored_responses = [response for response in responses if not response.evaluation.get("screening_gate")]
            minimum = interview.configuration.get("minimum_questions", 3)
            if len(scored_responses) < minimum and not time_expired:
                return Response({"detail": f"Answer at least {minimum} questions before completing."}, status=status.HTTP_409_CONFLICT)
            finalize_interview(interview, request.user)
        return Response(InterviewSessionSerializer(interview).data)
