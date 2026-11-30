import { cn } from "@/lib/utils";

/**
 * The store's type beside its name in the POSM screens (30 Nov): AF
 * (Autoform), AC (Autocruze) or AFAC (both), from the store's allowed brands.
 * Nothing for a line not linked to a portal store.
 */
const TONE: Record<string, string> = {
    AF: "bg-orange-100 text-orange-800",
    AC: "bg-sky-100 text-sky-800",
    AFAC: "bg-violet-100 text-violet-800",
};
const TITLE: Record<string, string> = { AF: "Autoform store", AC: "Autocruze store", AFAC: "Autoform and Autocruze store" };

export function StoreTypeTag({ b, className }: { b?: string | null; className?: string }) {
    const v = String(b ?? "").toUpperCase();
    if (!TONE[v]) return null;
    return <span title={TITLE[v]} className={cn("ml-1.5 inline-block rounded px-1 py-px align-middle text-[10px] font-black leading-4", TONE[v], className)}>{v}</span>;
}
