import { Building, Truck } from "lucide-react";
import type { PartnerSide } from "@/lib/partnerSide";

/**
 * A store that is both a franchise and a distributor, signed in without
 * picking a side (a session from before the Partner Portal, 9 Dec 2026):
 * it picks once here. Signing out and in again picks again.
 */
export function PartnerSideChooser({ name, onPick }: { name?: string | null; onPick: (side: PartnerSide) => void }) {
    const choice = (side: PartnerSide, Icon: typeof Building, label: string) => (
        <button type="button" onClick={() => onPick(side)}
            className="flex min-h-[120px] flex-col items-center justify-center gap-3 rounded-2xl border-2 border-orange-200 bg-white px-4 py-5 text-gray-900 transition hover:border-orange-500 hover:bg-orange-50">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-orange-600 text-white"><Icon className="h-6 w-6" aria-hidden /></span>
            <span className="text-base font-extrabold">{label}</span>
        </button>
    );
    return (
        <div className="flex min-h-screen w-full items-center justify-center bg-[#fffaf5] p-4">
            <div className="w-full max-w-md space-y-5 rounded-3xl border border-orange-100 bg-white p-6 shadow-sm">
                <div className="text-center">
                    {name && <p className="text-sm font-bold uppercase tracking-wide text-orange-600">{name}</p>}
                    <h1 className="mt-1 text-2xl font-extrabold text-gray-900">Open the portal as</h1>
                </div>
                <div className="grid grid-cols-2 gap-3">
                    {choice('franchise', Building, 'Franchise')}
                    {choice('distributor', Truck, 'Distributor')}
                </div>
            </div>
        </div>
    );
}
