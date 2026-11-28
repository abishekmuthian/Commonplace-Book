import { useState } from "react";
import type { Edition } from "./library";
import type { CoverSource } from "./ai/hybrid";

type CoverEvent = { coverSource: CoverSource; imageWidth?: number; imageHeight?: number; reason?: "placeholder" };

export function BookCover({ book, onResult }: { book: Edition; onResult?: (ok: boolean, event: CoverEvent) => void }) {
  const [index, setIndex] = useState(0);
  const cover = book.covers?.[index];
  if (!cover) return null;
  return <img key={cover.url} className="book-cover" src={cover.url} alt={`Cover of ${book.title}`} referrerPolicy="no-referrer"
    onLoad={event => {
      const { naturalWidth: imageWidth, naturalHeight: imageHeight } = event.currentTarget;
      const placeholder = cover.source.startsWith("google_books") && imageWidth === 128 && imageHeight === 170;
      onResult?.(!placeholder, { coverSource: cover.source, imageWidth, imageHeight, reason: placeholder ? "placeholder" : undefined });
      if (placeholder) setIndex(index + 1);
    }}
    onError={() => { onResult?.(false, { coverSource: cover.source }); setIndex(index + 1); }} />;
}
