import apiClient, { ensureCsrfToken } from "@/lib/api";
import { getApiErrorMessage } from "@/lib/apiHelpers";
import type {
  MarkingChangelogResponse,
  RestorePreview,
  RestorePreviewResult,
  RestoreVersionResult,
} from "./types";

export async function getMarkingChangelog(
  markingId: number,
): Promise<MarkingChangelogResponse | null> {
  try {
    const res = await apiClient.get<MarkingChangelogResponse>(
      `/markings/${markingId}/changelog/`,
      {
        withCredentials: true,
        headers: { Accept: "application/json" },
      },
    );
    return res.data;
  } catch {
    return null;
  }
}

export async function getCoverChangelog(
  coverId: number,
): Promise<MarkingChangelogResponse | null> {
  try {
    const res = await apiClient.get<MarkingChangelogResponse>(`/covers/${coverId}/changelog/`, {
      withCredentials: true,
      headers: { Accept: "application/json" },
    });
    return res.data;
  } catch {
    return null;
  }
}

async function getRestorePreview(path: string, versionNo: number): Promise<RestorePreviewResult> {
  try {
    const res = await apiClient.get<RestorePreview>(path, {
      params: { version_no: versionNo },
      withCredentials: true,
      headers: { Accept: "application/json" },
    });
    return { ok: true, preview: res.data };
  } catch (err: unknown) {
    return {
      ok: false,
      message: getApiErrorMessage(err, "Could not load what this restore would change."),
    };
  }
}

async function postRestoreVersion(path: string, versionNo: number): Promise<RestoreVersionResult> {
  await ensureCsrfToken();
  try {
    const res = await apiClient.post<{
      detail?: string;
      new_version_no?: number;
      limitations?: string[];
    }>(
      path,
      { version_no: versionNo },
      {
        withCredentials: true,
        headers: { "Content-Type": "application/json", Accept: "application/json" },
      },
    );
    return {
      ok: true,
      detail: res.data?.detail ?? "",
      newVersionNo: Number(res.data?.new_version_no ?? 0),
      limitations: Array.isArray(res.data?.limitations) ? res.data.limitations : [],
    };
  } catch (err: unknown) {
    return {
      ok: false,
      message: getApiErrorMessage(err, "Could not restore this version."),
    };
  }
}

export function getMarkingRestorePreview(
  markingId: number,
  versionNo: number,
): Promise<RestorePreviewResult> {
  return getRestorePreview(`/markings/${markingId}/restore-preview/`, versionNo);
}

export function getCoverRestorePreview(
  coverId: number,
  versionNo: number,
): Promise<RestorePreviewResult> {
  return getRestorePreview(`/covers/${coverId}/restore-preview/`, versionNo);
}

export function restoreMarkingVersion(
  markingId: number,
  versionNo: number,
): Promise<RestoreVersionResult> {
  return postRestoreVersion(`/markings/${markingId}/restore-version/`, versionNo);
}

export function restoreCoverVersion(
  coverId: number,
  versionNo: number,
): Promise<RestoreVersionResult> {
  return postRestoreVersion(`/covers/${coverId}/restore-version/`, versionNo);
}
