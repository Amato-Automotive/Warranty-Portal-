import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import api from "@/lib/api";
import {
    AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
    AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";

/**
 * Before a store's Distributor switch goes off (9 Dec 2026): while any store
 * is mapped to it, it stays on and says so; the stores are unmapped by hand
 * first, never by this switch.
 */
export function DistributorOffDialog({ store, onCancel, onConfirm }: {
    store: { id: string; name: string } | null; onCancel: () => void; onConfirm: (id: string) => void;
}) {
    const [count, setCount] = useState<number | null>(null);
    useEffect(() => {
        setCount(null);
        if (!store) return;
        let alive = true;
        api.get(`/admin/vendors/${store.id}/distributor-status`)
            .then(r => alive && setCount(Number(r.data.mapped_stores ?? 0)))
            .catch(() => alive && setCount(-1));
        return () => { alive = false; };
    }, [store?.id]);

    return (
        <AlertDialog open={Boolean(store)} onOpenChange={o => { if (!o) onCancel(); }}>
            <AlertDialogContent>
                <AlertDialogHeader>
                    <AlertDialogTitle>{count !== null && count > 0 ? `${store?.name} still has stores` : `Switch off Distributor for ${store?.name}?`}</AlertDialogTitle>
                    <AlertDialogDescription asChild>
                        <div className="space-y-2 text-sm text-slate-600">
                            {count === null ? <p className="flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" />Counting its stores…</p>
                                : count < 0 ? <p>Could not check the stores mapped to it. Try again.</p>
                                    : count === 0 ? <><p>No stores are mapped to it.</p><p>Its store login stays; only the distributor side goes.</p></>
                                        : <p><b className="text-slate-900">{count} store{count === 1 ? " is" : "s are"}</b> mapped to it, so it stays a distributor. Unmap them first to switch it off.</p>}
                        </div>
                    </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                    <AlertDialogCancel>{count === 0 ? "Keep it on" : "Close"}</AlertDialogCancel>
                    {count === 0 && (
                        <AlertDialogAction className="bg-red-600 hover:bg-red-700" onClick={() => store && onConfirm(store.id)}>Switch off</AlertDialogAction>
                    )}
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    );
}
