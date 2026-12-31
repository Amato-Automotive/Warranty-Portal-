import { useEffect, useState } from "react";
import api from "@/lib/api";

/**
 * This admin's own most used tabs (30 Dec 2026), for the sidebar's "Frequently
 * used". The server counts each tab the admin opens; the list is the same on
 * every device they sign in on. One shared copy for the desktop and phone menus.
 */
let tabs: string[] = [];
let loaded = false;
const listeners = new Set<(t: string[]) => void>();
const publish = (t: string[]) => { tabs = t; listeners.forEach(l => l(t)); };

async function refresh() {
    try { const r = await api.get("/admin/my-tabs"); publish(Array.isArray(r.data?.tabs) ? r.data.tabs : []); } catch { /* keep the last list */ }
}

/** One opening of a tab; the list is fetched again after it is counted. */
export async function countTab(tab: string) {
    if (tab === "overview" || tab === "profile") return;
    try { await api.post("/admin/my-tabs", { tab }); } catch { /* a missed count is fine */ }
    await refresh();
}

export function useMyTabs(): string[] {
    const [t, setT] = useState(tabs);
    useEffect(() => {
        listeners.add(setT);
        if (!loaded) { loaded = true; refresh(); }
        return () => { listeners.delete(setT); };
    }, []);
    return t;
}
