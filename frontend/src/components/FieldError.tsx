import { fieldErrorId } from "@/lib/fieldErrorProps";
import { cn } from "@/lib/utils";

/**
 * The error message under a form field. Its id is the one fieldErrorProps()
 * puts in the field's aria-describedby. Renders nothing when there is no error.
 */
export function FieldError({
  fieldId,
  message,
  className,
}: {
  fieldId: string;
  message: string | null | undefined;
  className?: string;
}) {
  if (!message) return null;
  return (
    <p id={fieldErrorId(fieldId)} className={cn("text-sm text-destructive", className)}>
      {message}
    </p>
  );
}
