export interface SubmitterNameFieldProps {
  name: string;
  value: boolean;
  canChange: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}

export function SubmitterNameField({
  name,
  value,
  canChange,
  disabled = false,
  onChange,
}: SubmitterNameFieldProps) {
  return (
    <div className="space-y-1">
      {canChange ? (
        <fieldset className="space-y-2" disabled={disabled}>
          <legend className="text-sm font-medium leading-none">
            Would you like your name to display as the submitter?
          </legend>
          <div className="flex items-center gap-6">
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input
                type="radio"
                name={name}
                value="yes"
                checked={value === true}
                onChange={() => onChange(true)}
                disabled={disabled}
                className="h-4 w-4 accent-primary"
              />
              Yes
            </label>
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input
                type="radio"
                name={name}
                value="no"
                checked={value === false}
                onChange={() => onChange(false)}
                disabled={disabled}
                className="h-4 w-4 accent-primary"
              />
              No
            </label>
          </div>
        </fieldset>
      ) : (
        <p className="text-xs text-muted-foreground">
          The original Contributor&apos;s public-name preference will stay unchanged.
        </p>
      )}
    </div>
  );
}

export default SubmitterNameField;
