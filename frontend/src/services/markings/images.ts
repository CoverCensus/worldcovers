import apiClient, { ensureCsrfToken } from "@/lib/api";
import { fetchAllPages, getApiErrorMessage } from "@/lib/apiHelpers";
import { normalizeAngle } from "@/lib/imageRotation";
import { mapImage } from "./mappers";
import type { CropDestination, ImageSubjectType, MarkingImage } from "./types";

export async function getImagesForSubject(params: {
  subjectType: ImageSubjectType;
  subjectId: number;
}): Promise<MarkingImage[]> {
  try {
    const results = await fetchAllPages<unknown>("/images/", {
      params: {
        subject_type: params.subjectType,
        subject_id: String(params.subjectId),
        ordering: "display_order",
      },
      label: "Images API",
    });
    return results
      .map((item) => mapImage(item, { requireIds: true }))
      .filter((x): x is MarkingImage => x != null);
  } catch {
    return [];
  }
}

export async function moveImageSubject(
  imageId: number,
  subjectType: "MARKING" | "COVER",
  subjectId: number,
  imageView: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    await ensureCsrfToken();
    await apiClient.patch(`/images/${imageId}/`, {
      subject_type: subjectType,
      subject_id: subjectId,
      image_view: imageView,
    });
    return { ok: true };
  } catch (err: unknown) {
    return {
      ok: false,
      message: getApiErrorMessage(err, "Could not reassign image."),
    };
  }
}

export async function cropImage(
  imageId: number,
  rect: { x: number; y: number; width: number; height: number },
  destination?: CropDestination,
  angle = 0,
): Promise<{ ok: true; imageId: number } | { ok: false; message: string }> {
  const turn = normalizeAngle(angle);
  await ensureCsrfToken();
  try {
    const { data } = await apiClient.post(`/images/${imageId}/crop/`, {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      ...(destination
        ? {
            subject_type: destination.subjectType,
            subject_id: destination.subjectId,
            image_view: destination.imageView ?? "FULL",
          }
        : {}),
      ...(turn !== 0 ? { angle: turn } : {}),
    });
    return { ok: true, imageId: data.image_id };
  } catch (err: unknown) {
    return {
      ok: false,
      message: getApiErrorMessage(err, "Could not crop image."),
    };
  }
}

export async function rotateImage(
  imageId: number,
  angle: number,
): Promise<{ ok: true } | { ok: false; message: string }> {
  await ensureCsrfToken();
  try {
    await apiClient.post(`/images/${imageId}/rotate/`, { angle: normalizeAngle(angle) });
    return { ok: true };
  } catch (err: unknown) {
    return {
      ok: false,
      message: getApiErrorMessage(err, "Could not rotate image."),
    };
  }
}

export async function updateImageCaption(
  imageId: number,
  caption: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  await ensureCsrfToken();
  try {
    await apiClient.post(`/images/${imageId}/caption/`, { image_description: caption });
    return { ok: true };
  } catch (err: unknown) {
    return {
      ok: false,
      message: getApiErrorMessage(err, "Could not save the caption."),
    };
  }
}

export async function deleteImage(
  imageId: number,
): Promise<{ ok: true } | { ok: false; message: string }> {
  await ensureCsrfToken();
  try {
    await apiClient.delete(`/images/${imageId}/`);
    return { ok: true };
  } catch (err: unknown) {
    return {
      ok: false,
      message: getApiErrorMessage(err, "Could not delete image."),
    };
  }
}

export async function updateImageDisplayOrder(
  imageId: number,
  displayOrder: number,
): Promise<MarkingImage | null> {
  try {
    await ensureCsrfToken();
    const res = await apiClient.patch(
      `/images/${imageId}/`,
      { display_order: displayOrder },
      {
        withCredentials: true,
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
      },
    );
    return mapImage(res.data);
  } catch {
    return null;
  }
}

export async function reorderImages(imageIdsInOrder: number[]): Promise<boolean> {
  if (imageIdsInOrder.length === 0) return true;
  const results = await Promise.all(
    imageIdsInOrder.map((id, idx) => updateImageDisplayOrder(id, idx)),
  );
  return results.every((row) => row !== null);
}
