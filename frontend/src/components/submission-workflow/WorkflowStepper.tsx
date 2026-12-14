import { useState } from "react";
import { AlertCircle, Loader2, Save } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SUBMISSION_LABELS } from "@/labels/submission";
import type { WorkflowStep } from "@/lib/submissionWorkflow";
import { cn } from "@/lib/utils";

export interface WorkflowStepperProps {
  activeStep: WorkflowStep;
  coverCount: number;
  markingCount: number;
  coverErrorCount: number;
  markingErrorCount: number;
  saving: boolean;
  dirty: boolean;
  batchId: number | null;
  onSelectStep: (step: WorkflowStep) => void;
  onSaveDraft: () => void;
  onCancel: () => void;
}

export function WorkflowStepper({
  activeStep,
  coverCount,
  markingCount,
  coverErrorCount,
  markingErrorCount,
  saving,
  dirty,
  batchId,
  onSelectStep,
  onSaveDraft,
  onCancel,
}: WorkflowStepperProps) {
  const [confirmCancelOpen, setConfirmCancelOpen] = useState(false);

  const totalErrorCount = coverErrorCount + markingErrorCount;

  const steps: Array<{
    key: WorkflowStep;
    label: string;
    count: number | null;
    errorCount: number;
  }> = [
    {
      key: "covers",
      label: "1. Covers",
      count: coverCount,
      errorCount: coverErrorCount,
    },
    {
      key: "markings",
      label: "2. Markings",
      count: markingCount,
      errorCount: markingErrorCount,
    },
    {
      key: "review",
      label: "3. Review",
      count: null,
      errorCount: totalErrorCount,
    },
  ];

  const handleCancelClick = () => {
    if (dirty) {
      setConfirmCancelOpen(true);
      return;
    }
    onCancel();
  };

  return (
    <>
      <div className="rounded-lg border border-border bg-card px-4 py-3 shadow-sm">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <nav
            aria-label="Submission steps"
            className="flex flex-wrap items-center gap-2"
          >
            {steps.map((step) => {
              const isActive = activeStep === step.key;
              return (
                <button
                  key={step.key}
                  type="button"
                  aria-current={isActive ? "step" : undefined}
                  onClick={() => onSelectStep(step.key)}
                  className={cn(
                    "inline-flex items-center gap-2 rounded-md border px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    isActive
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-background text-foreground hover:bg-muted",
                  )}
                >
                  <span>{step.label}</span>
                  {step.count != null && (
                    <Badge
                      variant={isActive ? "secondary" : "outline"}
                      className="px-1.5 py-0 text-xs"
                    >
                      {step.count}
                    </Badge>
                  )}
                  {step.errorCount > 0 && (
                    <Badge
                      variant="destructive"
                      className="inline-flex items-center gap-1 px-1.5 py-0 text-xs"
                      aria-label={`${step.errorCount} validation ${step.errorCount === 1 ? "issue" : "issues"}`}
                    >
                      <AlertCircle className="h-3 w-3" aria-hidden="true" />
                      {step.errorCount}
                    </Badge>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="flex flex-wrap items-center gap-2">
            {batchId != null && (
              <span className="text-xs text-muted-foreground mr-1">
                Draft #{batchId}
                {dirty ? " (unsaved changes)" : ""}
              </span>
            )}
            {batchId == null && dirty && (
              <span className="text-xs text-muted-foreground mr-1">
                Unsaved changes
              </span>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={saving}
              onClick={onSaveDraft}
            >
              {saving ? (
                <>
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" />
                  Saving...
                </>
              ) : (
                <>
                  <Save className="mr-1.5 h-4 w-4" aria-hidden="true" />
                  {SUBMISSION_LABELS.action.saveDraft}
                </>
              )}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={saving}
              onClick={handleCancelClick}
            >
              Cancel
            </Button>
          </div>
        </div>
      </div>

      <Dialog open={confirmCancelOpen} onOpenChange={setConfirmCancelOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Discard unsaved changes?</DialogTitle>
            <DialogDescription>
              You have unsaved changes in this submission. Leaving now will discard
              any edits made since your last saved draft.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setConfirmCancelOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => {
                setConfirmCancelOpen(false);
                onCancel();
              }}
            >
              Discard Changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export default WorkflowStepper;
