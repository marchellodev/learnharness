"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { RotateCwIcon, XIcon } from "lucide-react";
import type { ImageContent } from "@earendil-works/pi-ai";

/**
 * Draft photos: pictures of written work (taken with a nearby iPhone from
 * the paperclip's macOS menu) waiting to go out with a reply or a practice
 * thinking submission. They ride the native `images` channel of those
 * inputs; the server checks, resizes and refuses them for text-only models
 * (src/server/submission-images.ts), and the transcript shows them.
 *
 * A draft is kept until the server accepts the submission that carried it,
 * so a refusal loses nothing.
 */
export type DraftPhoto = Readonly<ImageContent>;

/** The image turned a quarter clockwise, re-encoded in its own format. The
 *  decode applies EXIF orientation, so the result is upright as shown. */
export async function rotatePhoto(photo: DraftPhoto): Promise<DraftPhoto> {
	const image = new Image();
	image.src = `data:${photo.mimeType};base64,${photo.data}`;
	await image.decode();
	const canvas = document.createElement("canvas");
	canvas.width = image.naturalHeight;
	canvas.height = image.naturalWidth;
	const context = canvas.getContext("2d");
	if (!context) throw new Error("Could not rotate the photo.");
	context.translate(canvas.width, 0);
	context.rotate(Math.PI / 2);
	context.drawImage(image, 0, 0);
	// Canvas encodes PNG, JPEG and WebP; anything else becomes PNG.
	const mimeType = ["image/png", "image/jpeg", "image/webp"].includes(photo.mimeType) ? photo.mimeType : "image/png";
	const url = canvas.toDataURL(mimeType, 0.92);
	return Object.freeze({ type: "image", mimeType, data: url.slice(url.indexOf(",") + 1) });
}

export interface DraftPhotos {
	photos: readonly DraftPhoto[];
	error?: string;
	add(photo: DraftPhoto): void;
	remove(photo: DraftPhoto): void;
	rotate(photo: DraftPhoto): Promise<void>;
	/** The current drafts, read synchronously at capture time. */
	snapshot(): DraftPhoto[];
	/** The server took these; drop them (newer drafts stay). */
	accepted(sent: readonly DraftPhoto[]): void;
}

export function useDraftPhotos(): DraftPhotos {
	const [photos, setPhotos] = useState<readonly DraftPhoto[]>([]);
	const [error, setError] = useState<string>();
	const ref = useRef(photos);
	const update = useCallback((next: (current: readonly DraftPhoto[]) => readonly DraftPhoto[]) => {
		ref.current = next(ref.current);
		setPhotos(ref.current);
	}, []);
	const add = useCallback((photo: DraftPhoto) => { setError(undefined); update(current => [...current, Object.freeze({ ...photo })]); }, [update]);
	const remove = useCallback((photo: DraftPhoto) => update(current => current.filter(item => item !== photo)), [update]);
	const rotate = useCallback(async (photo: DraftPhoto) => {
		setError(undefined);
		try {
			const rotated = await rotatePhoto(photo);
			update(current => current.map(item => item === photo ? rotated : item));
		} catch (err) {
			setError((err as Error).message);
		}
	}, [update]);
	const snapshot = useCallback(() => [...ref.current], []);
	const accepted = useCallback((sent: readonly DraftPhoto[]) => {
		if (sent.length) update(current => current.filter(item => !sent.includes(item)));
	}, [update]);
	return useMemo(() => ({ photos, error, add, remove, rotate, snapshot, accepted }), [photos, error, add, remove, rotate, snapshot, accepted]);
}

/** A draft photo, big enough to check which way up it is; click to see it
 *  full size (Esc or click closes). */
function DraftPhotoPreview({ photo, label }: { photo: DraftPhoto; label: string }) {
	const [open, setOpen] = useState(false);
	const uri = `data:${photo.mimeType};base64,${photo.data}`;
	useEffect(() => {
		if (!open) return;
		// A surfaced layer claims Esc at the document (keyboard-shortcuts.tsx).
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			event.preventDefault();
			event.stopPropagation();
			setOpen(false);
		};
		document.addEventListener("keydown", onKeyDown, true);
		return () => document.removeEventListener("keydown", onKeyDown, true);
	}, [open]);
	return (
		<>
			<button type="button" title={`${label} — click to enlarge`} aria-label={`Enlarge ${label}`} onClick={() => setOpen(true)} className="shrink-0 cursor-zoom-in overflow-hidden rounded-md border border-border">
				{/* eslint-disable-next-line @next/next/no-img-element -- local data URL */}
				<img src={uri} alt={label} className="block max-h-48 max-w-64 object-contain" />
			</button>
			{open && createPortal(
				<div role="dialog" aria-label={label} onClick={() => setOpen(false)} className="fixed inset-0 z-[100] flex cursor-zoom-out items-center justify-center bg-black/80 p-6">
					{/* eslint-disable-next-line @next/next/no-img-element -- local data URL */}
					<img src={uri} alt={label} className="max-h-full max-w-full object-contain" />
				</div>,
				document.body,
			)}
		</>
	);
}

export function DraftPhotoTray({ photos, error, disabled = false, onRemove, onRotate }: {
	photos: readonly DraftPhoto[];
	error?: string;
	disabled?: boolean;
	onRemove: (photo: DraftPhoto) => void;
	onRotate: (photo: DraftPhoto) => void;
}) {
	if (!photos.length && !error) return null;
	return (
		<div data-testid="draft-photos" className="px-2.5 pt-2" aria-live="polite">
			{photos.length > 0 && (
				<ul aria-label="Attached photos" className="flex flex-wrap gap-2">
					{photos.map((photo, index) => {
						const label = `Photo ${index + 1}`;
						return (
							<li key={index} className="flex min-w-0 max-w-full items-start gap-1">
								<DraftPhotoPreview photo={photo} label={label} />
								<div className="flex flex-col gap-1">
									<button type="button" aria-label={`Rotate ${label}`} title="Rotate 90° clockwise" disabled={disabled} onClick={() => onRotate(photo)} className="flex size-8 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40">
										<RotateCwIcon className="size-4" />
									</button>
									<button type="button" aria-label={`Remove ${label}`} disabled={disabled} onClick={() => onRemove(photo)} className="flex size-8 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40">
										<XIcon className="size-4" />
									</button>
								</div>
							</li>
						);
					})}
				</ul>
			)}
			{error && <p role="alert" className="py-1 text-xs text-destructive">{error}</p>}
			{photos.length > 0 && <p className="pt-1 text-xs text-muted-foreground">Photos need an image-capable model.</p>}
		</div>
	);
}
