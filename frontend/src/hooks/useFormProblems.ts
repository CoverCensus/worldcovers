import { useCallback, useState } from "react";

/** One problem in a form's error summary: what is wrong, and the id of the field it concerns. */
export interface FormProblem {
  targetId: string;
  message: string;
  /**
   * Set on a problem the form cannot work out again by itself (one the server
   * reported): what it is about, so the form can drop it when that thing changes.
   */
  about?: string;
}

/** A failure that belongs to no one field: a title, and what to do about it. */
export interface FormNotice {
  title: string;
  description?: string;
}

interface FormProblemsState {
  shown: boolean;
  notice: FormNotice | null;
  extra: FormProblem[];
  focusKey: number;
}

const HIDDEN: FormProblemsState = { shown: false, notice: null, extra: [], focusKey: 0 };

/**
 * What a form's error summary needs beyond the form's own error map (Trello
 * T136): whether a send has failed, a sentence for a failure that is not about
 * a field, and problems only the server knows about. Everything the form can
 * work out for itself (a missing field, an oversized picture, citations that
 * have not loaded) is derived by the form on each render, so its line leaves
 * when it is fixed. `focusKey` goes up on every failed send so the summary
 * takes focus each time, not only the first.
 */
export function useFormProblems() {
  const [state, setState] = useState<FormProblemsState>(HIDDEN);

  const show = useCallback((failure?: { notice?: FormNotice; extra?: FormProblem[] }) => {
    setState((current) => ({
      shown: true,
      notice: failure?.notice ?? null,
      extra: failure?.extra ?? [],
      focusKey: current.focusKey + 1,
    }));
  }, []);

  const clear = useCallback(() => {
    setState((current) => (current.shown ? { ...HIDDEN, focusKey: current.focusKey } : current));
  }, []);

  /** Drops the server-reported problems about one thing, once that thing has changed. */
  const clearAbout = useCallback((about: string) => {
    setState((current) =>
      current.extra.some((problem) => problem.about === about)
        ? { ...current, extra: current.extra.filter((problem) => problem.about !== about) }
        : current,
    );
  }, []);

  return { ...state, show, clear, clearAbout };
}
