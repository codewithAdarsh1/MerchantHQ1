import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
    Dialog,
    DialogContent,
    DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import WhatsAppConnectDialog from "@/components/WhatsAppConnectDialog";
import { cn } from "@/lib/utils";
import {
    Calculator,
    ImageIcon,
    LayoutDashboard,
    MessageSquare,
    Package,
    Plus,
    QrCode,
    Search,
    Settings,
    SlidersHorizontal,
    Zap,
} from "lucide-react";

interface CommandItem {
    id: string;
    group: "Navigate" | "Quick Action";
    label: string;
    hint: string;
    keywords: string;
    icon: typeof LayoutDashboard;
    run: () => void;
}

const PUBLIC_PATHS = new Set(["/", "/auth/callback", "/privacy-policy", "/terms"]);

export default function CommandPalette() {
    const navigate = useNavigate();
    const location = useLocation();
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState("");
    const [activeIndex, setActiveIndex] = useState(0);
    const [whatsappConnectOpen, setWhatsappConnectOpen] = useState(false);

    const canActivate =
        !PUBLIC_PATHS.has(location.pathname) &&
        Boolean(localStorage.getItem("access_token"));

    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
                if (!canActivate) return;
                e.preventDefault();
                setOpen((prev) => !prev);
            }
        };
        const onCustomOpen = () => {
            if (!canActivate) return;
            setOpen(true);
        };
        window.addEventListener("keydown", onKeyDown);
        window.addEventListener("merchanthq:open-command-palette", onCustomOpen);
        return () => {
            window.removeEventListener("keydown", onKeyDown);
            window.removeEventListener(
                "merchanthq:open-command-palette",
                onCustomOpen
            );
        };
    }, [canActivate]);

    useEffect(() => {
        if (!open) {
            setQuery("");
            setActiveIndex(0);
        }
    }, [open]);

    const items = useMemo<CommandItem[]>(
        () => [
            {
                id: "nav-dashboard",
                group: "Navigate",
                label: "Dashboard",
                hint: "KPIs & growth priorities",
                keywords: "home overview kpi net profit",
                icon: LayoutDashboard,
                run: () => navigate("/dashboard"),
            },
            {
                id: "nav-whatsapp",
                group: "Navigate",
                label: "WhatsApp Chats",
                hint: "Watch AI customer conversations and reply manually",
                keywords: "chats threads ai monitor whatsapp messages",
                icon: MessageSquare,
                run: () => navigate("/whatsapp-orders"),
            },
            {
                id: "nav-inventory",
                group: "Navigate",
                label: "Inventory",
                hint: "SKUs, cover days & reorder alerts",
                keywords: "stock sku product catalog restock",
                icon: Package,
                run: () => navigate("/inventory"),
            },
            {
                id: "nav-inventory-combos",
                group: "Navigate",
                label: "Inventory: Combos & Bundles",
                hint: "Manage optional bundle packs",
                keywords: "combo bundle pack kit group",
                icon: Package,
                run: () => navigate("/inventory?tab=combos"),
            },
            {
                id: "nav-orders",
                group: "Navigate",
                label: "Orders & Bookkeeping",
                hint: "Orders ledger, invoices, P&L & WhatsApp payment QRs",
                keywords: "orders invoices payments esewa khalti cod qr accounting profit loss expenses vat tax",
                icon: Calculator,
                run: () => navigate("/chat/payments"),
            },
            {
                id: "nav-wa-payments",
                group: "Navigate",
                label: "WhatsApp Payment Settings",
                hint: "Toggle COD, eSewa QR & Khalti QR for WhatsApp checkout",
                keywords: "esewa khalti cod qr payment settings whatsapp",
                icon: QrCode,
                run: () => navigate("/chat/payments?view=payments"),
            },
            {
                id: "nav-chat",
                group: "Navigate",
                label: "AI Advisor",
                hint: "Ask advisor about your store",
                keywords: "advisor gemini prompt chat",
                icon: MessageSquare,
                run: () => navigate("/chat"),
            },
            {
                id: "nav-campaigns",
                group: "Navigate",
                label: "Marketing",
                hint: "Ad posters & social captions",
                keywords: "poster ad instagram promo campaign",
                icon: ImageIcon,
                run: () => navigate("/campaigns"),
            },
            {
                id: "nav-automations",
                group: "Navigate",
                label: "Automations",
                hint: "Workflows & payment follow-ups",
                keywords: "rules triggers reminders",
                icon: Zap,
                run: () => navigate("/automations"),
            },
            {
                id: "nav-settings-connections",
                group: "Navigate",
                label: "Settings: Connections",
                hint: "WhatsApp link & Google Sheets",
                keywords: "whatsapp sheets integration qr",
                icon: Settings,
                run: () => navigate("/chat/settings?tab=connections"),
            },
            {
                id: "nav-settings-discounts",
                group: "Navigate",
                label: "Settings: Discounts & Offers",
                hint: "Owner-defined % or fixed amount auto discounts",
                keywords: "discount percent promo code offer auto preferences",
                icon: SlidersHorizontal,
                run: () => navigate("/chat/settings?tab=discounts"),
            },
            {
                id: "act-new-expense",
                group: "Quick Action",
                label: "Record Operating Expense",
                hint: "Log restock, delivery, rent or ads cost",
                keywords: "create expense bookkeeping cost",
                icon: Plus,
                run: () => navigate("/chat/payments?action=new-expense"),
            },
            {
                id: "act-new-sku",
                group: "Quick Action",
                label: "Add Product (SKU)",
                hint: "Add item to live inventory catalog",
                keywords: "create product inventory item",
                icon: Plus,
                run: () => navigate("/inventory?action=new-sku"),
            },
            {
                id: "act-new-wa-chat",
                group: "Quick Action",
                label: "New Customer WhatsApp Chat",
                hint: "Start an order intake thread",
                keywords: "start whatsapp customer chat",
                icon: Plus,
                run: () => navigate("/whatsapp-orders?action=new-chat"),
            },
            {
                id: "act-pair-whatsapp",
                group: "Quick Action",
                label: "Connect WhatsApp Business",
                hint: "Scan QR code or check WhatsApp status",
                keywords: "qr evolution connect link whatsapp",
                icon: QrCode,
                run: () => setWhatsappConnectOpen(true),
            },
        ],
        [navigate]
    );

    const filtered = useMemo(() => {
        const q = query.trim().toLowerCase();
        if (!q) return items;
        return items.filter(
            (item) =>
                item.label.toLowerCase().includes(q) ||
                item.hint.toLowerCase().includes(q) ||
                item.keywords.toLowerCase().includes(q)
        );
    }, [items, query]);

    useEffect(() => {
        setActiveIndex(0);
    }, [query]);

    const executeItem = (item?: CommandItem) => {
        if (!item) return;
        setOpen(false);
        item.run();
    };

    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === "ArrowDown") {
            e.preventDefault();
            setActiveIndex((prev) =>
                filtered.length === 0 ? 0 : (prev + 1) % filtered.length
            );
        } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActiveIndex((prev) =>
                filtered.length === 0
                    ? 0
                    : (prev - 1 + filtered.length) % filtered.length
            );
        } else if (e.key === "Enter") {
            e.preventDefault();
            executeItem(filtered[activeIndex]);
        }
    };

    return (
        <>
            <Dialog open={open} onOpenChange={setOpen}>
                <DialogContent
                    aria-label="Quick command palette"
                    className="sm:max-w-lg p-0 overflow-hidden gap-0"
                >
                    <DialogTitle className="sr-only">
                        Quick Navigation and Actions
                    </DialogTitle>
                    <div className="flex items-center gap-2.5 px-4 pr-11 py-3 border-b border-slate-200/80">
                        <Search className="w-4 h-4 text-slate-400 shrink-0" />
                        <Input
                            autoFocus
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            onKeyDown={handleKeyDown}
                            placeholder="Jump to workspace or run quick action..."
                            aria-label="Search commands"
                            className="border-0 shadow-none focus-visible:ring-0 px-0 h-8 text-sm bg-transparent"
                        />
                        <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 text-[10px] font-mono text-slate-400 border border-slate-200 rounded bg-slate-50 shrink-0">
                            ESC
                        </kbd>
                    </div>

                    <div className="max-h-80 overflow-y-auto p-2 space-y-1">
                        {filtered.length === 0 ? (
                            <p className="py-8 text-center text-sm text-slate-500">
                                No matching pages or actions for &ldquo;{query}
                                &rdquo;
                            </p>
                        ) : (
                            filtered.map((item, idx) => {
                                const Icon = item.icon;
                                const isActive = idx === activeIndex;
                                return (
                                    <button
                                        key={item.id}
                                        type="button"
                                        onMouseEnter={() => setActiveIndex(idx)}
                                        onClick={() => executeItem(item)}
                                        className={cn(
                                            "w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg text-left transition-colors",
                                            isActive
                                                ? "bg-emerald-50 text-emerald-950"
                                                : "text-slate-700 hover:bg-slate-50"
                                        )}
                                    >
                                        <div className="flex items-center gap-3 min-w-0">
                                            <span
                                                className={cn(
                                                    "w-8 h-8 rounded-md flex items-center justify-center shrink-0 border",
                                                    isActive
                                                        ? "bg-white border-emerald-200 text-emerald-700"
                                                        : "bg-slate-50 border-slate-200/80 text-slate-500"
                                                )}
                                            >
                                                <Icon className="w-4 h-4" />
                                            </span>
                                            <div className="min-w-0">
                                                <p className="text-sm font-medium truncate">
                                                    {item.label}
                                                </p>
                                                <p className="text-xs text-slate-500 truncate">
                                                    {item.hint}
                                                </p>
                                            </div>
                                        </div>
                                        <span className="text-[11px] font-medium text-slate-400 shrink-0">
                                            {item.group}
                                        </span>
                                    </button>
                                );
                            })
                        )}
                    </div>
                </DialogContent>
            </Dialog>

            <WhatsAppConnectDialog
                open={whatsappConnectOpen}
                onOpenChange={setWhatsappConnectOpen}
                onStatusChange={() => {
                    window.dispatchEvent(
                        new CustomEvent("merchanthq:workspace-updated")
                    );
                }}
            />
        </>
    );
}
