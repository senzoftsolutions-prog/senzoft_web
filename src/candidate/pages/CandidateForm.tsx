import { useState, type ComponentProps, type SubmitEvent } from "react";
import { createPortal } from "react-dom";

type Control = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

function control(element: EventTarget): element is Control {
  return element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement;
}

export function CandidateForm({ onSubmit, children, ...props }: ComponentProps<"form">) {
  const [errors, setErrors] = useState(new Map<Control, string>());

  function check(field: Control) {
    const blank = field.required && field.value.length > 0 && !field.value.trim();
    const mismatch = field.name === "confirm" && field.value !== field.form?.querySelector<HTMLInputElement>('[name="password"]')?.value;
    field.setCustomValidity(blank ? "Enter a value." : mismatch ? "Passwords do not match." : "");
    const message = field.validity.patternMismatch ? field.title || field.validationMessage : field.validationMessage;
    field.setAttribute("aria-invalid", String(Boolean(message)));
    return message;
  }

  function validate(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = new Map<Control, string>();
    for (const field of Array.from(event.currentTarget.elements)) {
      if (!control(field) || !field.willValidate) continue;
      const message = check(field);
      if (message) next.set(field, message);
    }
    setErrors(next);
    if (next.size) next.keys().next().value?.focus();
    else onSubmit?.(event);
  }

  function update(field: Control) {
    const message = check(field);
    setErrors(previous => {
      const next = new Map(previous);
      if (message) next.set(field, message);
      else next.delete(field);
      return next;
    });
  }

  return <form {...props} noValidate onSubmit={validate}
    onBlur={event => { if (control(event.target)) update(event.target); }}
    onChange={event => {
      const field = event.target;
      if (!control(field)) return;
      if (errors.has(field)) update(field);
      if (field.name === "password") {
        const confirm = field.form?.querySelector<HTMLInputElement>('[name="confirm"]');
        if (confirm?.value) update(confirm);
      }
    }}>
    {children}
    {Array.from(errors, ([field, message]) => {
      const label = field.closest("label");
      return label && field.isConnected && createPortal(<small role="alert" className="candidate-field-error">{message}</small>, label);
    })}
  </form>;
}
