"""Generate a stable, role-level software development assessment."""

from random import Random

from .models import InterviewQuestion


QUESTION_COUNT = 30

TOPICS = (
    ("collections", "Choose a collection for tracking {item} IDs and explain how you would detect duplicates.", "Compare two data structures for tracking {item} IDs under frequent updates. Discuss lookup cost and memory."),
    ("validation", "Describe three checks you would apply before accepting a new {item}.", "Design validation for {item} edits from several clients. Explain how you would handle stale clients and malformed requests."),
    ("debugging", "A {item} list unexpectedly appears empty. What would you check first, and how would you isolate the cause?", "A {item} list intermittently appears empty after a release. Explain how you would correlate the failure with changes and verify a fix."),
    ("testing", "Describe one unit test and one integration test for creating a {item}.", "Plan tests for creating a {item} across an API and database. Explain how you would cover failures and avoid flaky tests."),
    ("APIs", "Sketch a request and response for retrieving a {item}. What should happen when it does not exist?", "Design pagination for a changing {item} list. Explain the API contract and how clients handle duplicates or missing records."),
    ("SQL", "Write a SQL query or pseudocode to count {item} records by owner.", "A query joining owners and {item} records returns incorrect counts. Explain likely causes and how you would check the query plan."),
    ("version control", "You and a teammate edit the same {item} feature. Describe how you would deal with a merge conflict.", "Two releases depend on overlapping {item} changes. Explain how you would split, review and release the changes safely."),
    ("error handling", "What should users see when saving a {item} fails? What should the developer log?", "A downstream service may fail while saving a {item}. Describe error propagation, safe retries and user feedback."),
    ("access control", "How would you check that a signed-in user can view a specific {item}?", "Design access checks for {item} records shared across teams. Describe how you would test the permission boundaries."),
    ("accessibility", "How would you make a form for submitting a {item} usable with a keyboard and screen reader?", "Explain how you would make a live-updating {item} list usable with assistive technology while preserving focus."),
    ("performance", "A screen loads hundreds of {item} records slowly. Describe one measurement and one simple improvement.", "A {item} search endpoint slows under load. Explain how you would measure where the time goes and evaluate caching or indexing."),
    ("maintainability", "Two parts of the code format a {item} differently. How would you improve consistency?", "Propose a safe migration from duplicated {item} logic to a shared implementation while preserving caller behavior."),
    ("release practices", "What checks would you run before deploying a change to a {item} feature?", "Plan a backwards-compatible rollout and rollback for a new required field on {item} records."),
    ("data consistency", "A user clicks Save twice when creating a {item}. How would you prevent duplicate records?", "Two requests edit the same {item} concurrently. Compare two ways to prevent lost updates and explain your choice."),
    ("observability", "What information would help you investigate a failed {item} update without exposing private data?", "Choose metrics and logs to detect a rise in failed {item} updates. Explain how you would make the signals actionable."),
)
RECORD_TYPES = ("support ticket", "product", "calendar event", "inventory item", "course", "reservation", "task", "invoice")


def assessment_level(job):
    level = f"{job.experience_level} {job.title}".lower()
    if any(label in level for label in ("senior", "lead", "principal", "staff", "architect")):
        return "Senior"
    if any(label in level for label in ("junior", "entry", "fresher", "intern", "graduate")):
        return "Junior"
    if any(label in level for label in ("associate", "mid", "intermediate")):
        return "Associate"
    if job.minimum_experience >= 5:
        return "Senior"
    return "Associate" if job.minimum_experience >= 2 else "Junior"


def assessment_questions(interview):
    level = interview.configuration["level"]
    rng = Random(str(interview.public_id))
    questions = []
    for topic, junior, associate in TOPICS:
        first, second = rng.sample(RECORD_TYPES, 2)
        prompt = junior if level == "Junior" else associate
        for index, item in enumerate((first, second)):
            if level == "Senior":
                follow_up = (" Include migration risks and how you would monitor the rollout.", " Include failure modes and justify the trade-offs you would document.")[index]
            elif level == "Associate":
                follow_up = (" Include a concrete example.", " Describe how you would verify your approach.")[index]
            else:
                follow_up = (" Use a short example.", " Explain how you would check your result.")[index]
            questions.append((topic, prompt.format(item=item) + follow_up))
    rng.shuffle(questions)
    return [
        InterviewQuestion(
            interview=interview, sequence=sequence, question=question,
            category=InterviewQuestion.Category.TECHNICAL,
            difficulty={"Junior": "EASY", "Associate": "MEDIUM", "Senior": "HARD"}[level],
            metadata={"topic": topic},
        )
        for sequence, (topic, question) in enumerate(questions, 1)
    ]
