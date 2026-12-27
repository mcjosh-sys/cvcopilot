import { isUrl } from "@/lib/utils";
import { useEffect, useState } from "react";

/** A URL to show a photo: an object URL for a picked file, or the photo's own URL. */
export function useFileUrl(file: File | string | null | undefined) {
  const [objectUrl, setObjectUrl] = useState<{ file: File; url: string } | null>(null);

  useEffect(() => {
    if (!(file instanceof File)) return;
    const url = URL.createObjectURL(file);
    // An object URL is an outside resource that must be revoked, so it's
    // made here and kept in state; it can't be worked out while rendering.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setObjectUrl({ file, url });
    return () => URL.revokeObjectURL(url);
  }, [file]);

  if (file instanceof File) {
    return { url: objectUrl?.file === file ? objectUrl.url : null, isObjectUrl: true };
  }
  return { url: isUrl(file) ? (file as string) : null, isObjectUrl: false };
}
