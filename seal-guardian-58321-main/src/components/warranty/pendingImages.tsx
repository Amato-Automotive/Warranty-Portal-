import { useCallback, useEffect, useRef, useState } from "react";
import { FileText, X } from "lucide-react";
import api from "@/lib/api";

/*
 * An image the admin picked to replace one on a warranty, held in the browser
 * until they press Save.
 *
 * Replacing used to upload the moment a file was picked, so Cancel could not
 * undo it and admins found images changed that they never saved (4 Dec 2026).
 * Now the new image only shows as a preview marked "not saved"; Save uploads
 * it (the same /photo endpoint, which logs the old image's link), and Cancel,
 * closing the panel or moving to another warranty drops it.
 */

export interface PendingImage { file: File; url: string; isPdf: boolean }

export function usePendingImages() {
    const [pending, setPending] = useState<Record<string, PendingImage>>({});
    const ref = useRef(pending);
    ref.current = pending;

    const stage = useCallback((field: string, file: File) => {
        setPending(p => {
            if (p[field]) URL.revokeObjectURL(p[field].url);
            const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
            return { ...p, [field]: { file, url: URL.createObjectURL(file), isPdf } };
        });
    }, []);

    const drop = useCallback((field: string) => {
        setPending(p => {
            if (!p[field]) return p;
            URL.revokeObjectURL(p[field].url);
            const { [field]: _, ...rest } = p;
            return rest;
        });
    }, []);

    const clear = useCallback(() => {
        setPending(p => {
            Object.values(p).forEach(x => URL.revokeObjectURL(x.url));
            return Object.keys(p).length ? {} : p;
        });
    }, []);

    useEffect(() => () => Object.values(ref.current).forEach(x => URL.revokeObjectURL(x.url)), []);

    /*
     * Upload every held image, one at a time. Each one saved leaves the list;
     * on a failure the rest stay held, so pressing Save again retries only them.
     * Returns how many were saved; throws on the first failure.
     */
    const uploadAll = useCallback(async (uid: string) => {
        let saved = 0;
        for (const [field, img] of Object.entries(ref.current)) {
            const form = new FormData();
            form.append("field", field);
            form.append("image", img.file);
            await api.put(`/admin/warranties/${uid}/photo`, form, { headers: { "Content-Type": "multipart/form-data" } });
            drop(field);
            saved++;
        }
        return saved;
    }, [drop]);

    return { pending, count: Object.keys(pending).length, stage, drop, clear, uploadAll };
}

/* The new image over the old one's thumbnail, until Save. The parent must be `relative`. */
export function PendingImageLayer({ image, onDiscard }: { image?: PendingImage; onDiscard: () => void }) {
    if (!image) return null;
    return (
        <div className="absolute inset-0 z-30 bg-white" onClick={e => e.stopPropagation()}>
            {image.isPdf ? (
                <div className="w-full h-full flex flex-col items-center justify-center bg-blue-50 text-blue-600">
                    <FileText className="h-8 w-8 mb-1" />
                    <span className="text-[10px] font-medium px-2 text-center break-all line-clamp-2">{image.file.name}</span>
                </div>
            ) : (
                <img src={image.url} alt="New image, not saved yet" className="w-full h-full object-contain" />
            )}
            <div className="absolute inset-x-0 bottom-0 bg-amber-500 text-white text-[10px] font-bold uppercase tracking-wide text-center py-1">
                New · saves on Save
            </div>
            <button
                type="button"
                title="Keep the old image"
                aria-label="Keep the old image"
                onClick={onDiscard}
                className="absolute top-1 right-1 h-7 w-7 rounded-full bg-white/95 shadow flex items-center justify-center text-slate-700 hover:bg-white"
            >
                <X className="h-4 w-4" />
            </button>
        </div>
    );
}
