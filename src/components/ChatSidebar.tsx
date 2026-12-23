import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
    ChevronDown,
    ChevronLeft,
    ChevronRight,
    ExternalLink,
    ImageIcon,
    LayoutDashboard,
    Loader2,
    LogOut,
    Menu,
    MessageSquare,
    Mic,
    Package,
    Receipt,
    Settings,
    Sparkles,
    Store,
    Zap,
} from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";
import ConversationHistory from "@/components/ConversationHistory";
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";
import { authApi, ordersApi, whatsappOrdersApi } from "@/lib/api";
import { useAppLanguage } from "@/lib/i18n";

interface ChatSidebarProps {
    currentPath?: string;
    hideMobileChrome?: boolean;
}

const MORE_PATHS = new Set(["/campaigns", "/automations", "/chat/settings"]);

export default function ChatSidebar({
    currentPath,
    hideMobileChrome = false,
}: ChatSidebarProps) {
    const location = useLocation();
    const activePath = currentPath ?? location.pathname;
    const { lang, setLang, t } = useAppLanguage();
    const [collapsed, setCollapsed] = useState(false);
    const [mobileOpen, setMobileOpen] = useState(false);
    const [moreOpen, setMoreOpen] = useState(() => MORE_PATHS.has(activePath));
    const [merchantName, setMerchantName] = useState<string>("");
    const [merchantEmail, setMerchantEmail] = useState<string>("");
    const [signingOut, setSigningOut] = useState(false);
    const [counts, setCounts] = useState<{
        whatsapp: number;
        inventory: number;
        orders: number;
    }>({ whatsapp: 0, inventory: 0, orders: 0 });
    const [storeSlug, setStoreSlug] = useState<string>("");
    const navigate = useNavigate();

    useEffect(() => {
        if (MORE_PATHS.has(activePath)) {
            setMoreOpen(true);
        }
    }, [activePath]);

    const loadSidebarState = useCallback(async () => {
        try {
            const [userRes, waRes, ordersRes] = await Promise.allSettled([
                authApi.getCurrentUser(),
                whatsappOrdersApi.getWorkspace(),
                ordersApi.list(),
            ]);

            if (userRes.status === "fulfilled") {
                const user = userRes.value as {
                    name?: string | null;
                    email?: string;
                };
                setMerchantName(user.name || "My Shop");
                setMerchantEmail(user.email || "");
            }

            const openThreads =
                waRes.status === "fulfilled"
                    ? waRes.value.threads.filter(
                          (th) => th.status !== "completed"
                      ).length
                    : 0;
            const lowStock =
                waRes.status === "fulfilled"
                    ? waRes.value.inventory.filter(
                          (i) =>
                              i.stock_policy !== "discontinue" &&
                              i.stock_qty <= i.low_stock_threshold
                      ).length
                    : 0;
            const pendingOrders =
                ordersRes.status === "fulfilled"
                    ? ordersRes.value.stats.pending_count
                    : 0;

            if (waRes.status === "fulfilled" && waRes.value.store_slug) {
                setStoreSlug(waRes.value.store_slug);
            }

            setCounts({
                whatsapp: openThreads,
                inventory: lowStock,
                orders: pendingOrders,
            });
        } catch {
            // Ignore sidebar background fetch errors
        }
    }, []);

    useEffect(() => {
        loadSidebarState();
        const onWorkspaceUpdated = () => {
            void loadSidebarState();
        };
        window.addEventListener(
            "merchanthq:workspace-updated",
            onWorkspaceUpdated
        );
        return () => {
            window.removeEventListener(
                "merchanthq:workspace-updated",
                onWorkspaceUpdated
            );
        };
    }, [loadSidebarState]);

    const handleSignOut = async () => {
        if (signingOut) return;
        setSigningOut(true);
        try {
            await authApi.logout();
        } catch {
            localStorage.removeItem("access_token");
            localStorage.removeItem("refresh_token");
        } finally {
            setSigningOut(false);
        }
        navigate("/");
    };

    const openVoiceAssistant = (isMobile: boolean) => {
        if (isMobile) setMobileOpen(false);
        window.dispatchEvent(
            new CustomEvent("merchanthq:open-voice", {
                detail: { autoListen: true },
            })
        );
    };

    // Everyday shop essentials — only 5 calm items visible by default
    const mainItems = [
        {
            icon: LayoutDashboard,
            label: t("Home", "होम"),
            path: "/dashboard",
            count: 0,
        },
        {
            icon: MessageSquare,
            label: t("WhatsApp", "ह्वाट्सएप"),
            path: "/whatsapp-orders",
            count: counts.whatsapp,
        },
        {
            icon: Receipt,
            label: t("Bills", "बिल"),
            path: "/chat/payments",
            count: counts.orders,
        },
        {
            icon: Package,
            label: t("Stock", "सामान"),
            path: "/inventory",
            count: counts.inventory,
        },
        {
            icon: Sparkles,
            label: t("AI Chat", "एआई सल्लाह"),
            path: "/chat",
            count: 0,
        },
    ];

    const moreItems = [
        {
            icon: ImageIcon,
            label: t("Marketing", "प्रचार"),
            path: "/campaigns",
        },
        {
            icon: Zap,
            label: t("Automations", "अटोमेसन"),
            path: "/automations",
        },
        {
            icon: Settings,
            label: t("Settings", "सेटिङ"),
            path: "/chat/settings",
        },
    ];

    const SidebarContent = ({ isMobile = false }: { isMobile?: boolean }) => (
        <div className="flex flex-col h-full">
            <div className="h-16 px-4 flex items-center justify-between border-b border-border/70">
                {(!collapsed || isMobile) && (
                    <button
                        type="button"
                        onClick={() => {
                            navigate("/dashboard");
                            if (isMobile) setMobileOpen(false);
                        }}
                        className="flex items-center gap-2.5 font-bold text-base tracking-tight text-foreground whitespace-nowrap hover:text-primary transition-colors"
                    >
                        <span className="w-8 h-8 rounded-lg bg-primary text-primary-foreground flex items-center justify-center shrink-0">
                            <Store className="w-4 h-4" />
                        </span>
                        <span>MerchantHQ</span>
                    </button>
                )}
                {!isMobile && (
                    <Button
                        variant="ghost"
                        size="icon"
                        aria-label={
                            collapsed ? "Expand sidebar" : "Collapse sidebar"
                        }
                        onClick={() => setCollapsed(!collapsed)}
                        className={cn(
                            "h-8 w-8 text-muted-foreground hover:text-foreground",
                            collapsed ? "mx-auto" : "ml-auto"
                        )}
                    >
                        {collapsed ? (
                            <ChevronRight className="w-4 h-4" />
                        ) : (
                            <ChevronLeft className="w-4 h-4" />
                        )}
                    </Button>
                )}
            </div>

            <nav
                aria-label="Workspace navigation"
                className="flex-1 p-3 space-y-1.5 overflow-y-auto"
            >
                {/* Prominent Voice Command button right in the sidebar */}
                <button
                    type="button"
                    onClick={() => openVoiceAssistant(isMobile)}
                    title={collapsed && !isMobile ? t("Speak command", "बोलेर चलाउनुहोस्") : undefined}
                    className={cn(
                        "w-full flex items-center gap-2.5 h-10 px-3 mb-3 rounded-lg bg-primary text-primary-foreground text-sm font-medium hover:bg-primary/90 transition-colors whitespace-nowrap",
                        collapsed && !isMobile && "justify-center px-2"
                    )}
                >
                    <Mic className="w-4 h-4 shrink-0" />
                    {(!collapsed || isMobile) && (
                        <span className="truncate">
                            {t("Speak to Shop", "बोलेर चलाउनुहोस्")}
                        </span>
                    )}
                </button>

                {mainItems.map((item) => {
                    const isActive =
                        activePath === item.path ||
                        (item.path === "/chat" &&
                            activePath.startsWith("/chat/") &&
                            !activePath.startsWith("/chat/payments") &&
                            !activePath.startsWith("/chat/settings"));

                    return (
                        <Button
                            key={item.path}
                            variant="ghost"
                            title={collapsed && !isMobile ? item.label : undefined}
                            className={cn(
                                "w-full justify-start whitespace-nowrap font-medium h-10 transition-colors",
                                isActive
                                    ? "bg-sidebar-accent text-sidebar-accent-foreground border border-primary/20 hover:bg-sidebar-accent font-semibold"
                                    : "text-sidebar-foreground hover:text-foreground hover:bg-secondary border border-transparent",
                                collapsed && !isMobile && "justify-center px-2"
                            )}
                            onClick={() => {
                                navigate(item.path);
                                if (isMobile) setMobileOpen(false);
                            }}
                        >
                            <item.icon
                                className={cn(
                                    "w-4 h-4 shrink-0",
                                    isActive
                                        ? "text-primary"
                                        : "text-muted-foreground",
                                    (!collapsed || isMobile) && "mr-3"
                                )}
                            />
                            {(!collapsed || isMobile) && (
                                <span className="flex-1 text-left truncate">
                                    {item.label}
                                </span>
                            )}
                            {(!collapsed || isMobile) && item.count > 0 && (
                                <span
                                    className={cn(
                                        "ml-2 text-xs font-mono tabular-nums shrink-0",
                                        isActive
                                            ? "text-primary font-semibold"
                                            : "text-muted-foreground"
                                    )}
                                >
                                    {item.count}
                                </span>
                            )}
                        </Button>
                    );
                })}

                {/* Collapsible More Tools so beginners aren't overwhelmed */}
                <div className="pt-3 mt-3 border-t border-border/70">
                    {(!collapsed || isMobile) && (
                        <button
                            type="button"
                            onClick={() => setMoreOpen((v) => !v)}
                            aria-expanded={moreOpen}
                            className="w-full flex items-center justify-between px-3 py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
                        >
                            <span>{t("More tools", "थप सेवाहरू")}</span>
                            <ChevronDown
                                className={cn(
                                    "w-3.5 h-3.5 transition-transform",
                                    moreOpen && "rotate-180"
                                )}
                            />
                        </button>
                    )}

                    {(moreOpen || collapsed) && (
                        <div className="mt-1 space-y-1">
                            {moreItems.map((item) => {
                                const isActive = activePath === item.path;
                                return (
                                    <Button
                                        key={item.path}
                                        variant="ghost"
                                        title={collapsed && !isMobile ? item.label : undefined}
                                        className={cn(
                                            "w-full justify-start whitespace-nowrap font-medium h-9 transition-colors",
                                            isActive
                                                ? "bg-sidebar-accent text-sidebar-accent-foreground font-semibold"
                                                : "text-muted-foreground hover:text-foreground hover:bg-secondary",
                                            collapsed && !isMobile && "justify-center px-2"
                                        )}
                                        onClick={() => {
                                            navigate(item.path);
                                            if (isMobile) setMobileOpen(false);
                                        }}
                                    >
                                        <item.icon
                                            className={cn(
                                                "w-4 h-4 shrink-0",
                                                isActive
                                                    ? "text-primary"
                                                    : "text-muted-foreground",
                                                (!collapsed || isMobile) && "mr-3"
                                            )}
                                        />
                                        {(!collapsed || isMobile) && (
                                            <span className="truncate">{item.label}</span>
                                        )}
                                    </Button>
                                );
                            })}

                            {storeSlug && (
                                <a
                                    href={`/store/${storeSlug}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    title={collapsed && !isMobile ? t("Shop Link", "पसल लिंक") : undefined}
                                    className={cn(
                                        "flex items-center h-9 px-3 rounded-md text-sm font-medium text-primary hover:bg-sidebar-accent transition-colors whitespace-nowrap",
                                        collapsed && !isMobile && "justify-center px-2"
                                    )}
                                >
                                    <Store
                                        className={cn(
                                            "w-4 h-4 shrink-0 text-primary",
                                            (!collapsed || isMobile) && "mr-3"
                                        )}
                                    />
                                    {(!collapsed || isMobile) && (
                                        <span className="flex-1 truncate">
                                            {t("Online Shop Link", "अनलाइन पसल लिंक")}
                                        </span>
                                    )}
                                    {(!collapsed || isMobile) && (
                                        <ExternalLink className="w-3.5 h-3.5 opacity-70 shrink-0" />
                                    )}
                                </a>
                            )}
                        </div>
                    )}
                </div>

                {activePath.startsWith("/chat") && !activePath.startsWith("/chat/payments") && !activePath.startsWith("/chat/settings") && (
                    <div className="pt-2 border-t border-border/70 mt-2">
                        <ConversationHistory collapsed={collapsed && !isMobile} />
                    </div>
                )}
            </nav>

            <div className="p-3 border-t border-border/70 space-y-2.5">
                {/* Clean English / नेपाली switcher */}
                {(!collapsed || isMobile) && (
                    <div
                        role="group"
                        aria-label="App language"
                        className="grid grid-cols-2 p-1 rounded-lg bg-secondary border border-border/70"
                    >
                        <button
                            type="button"
                            onClick={() => setLang("en")}
                            className={cn(
                                "py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap",
                                lang === "en"
                                    ? "bg-white text-foreground shadow-sm"
                                    : "text-muted-foreground hover:text-foreground"
                            )}
                        >
                            English
                        </button>
                        <button
                            type="button"
                            onClick={() => setLang("ne")}
                            className={cn(
                                "py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap",
                                lang === "ne"
                                    ? "bg-white text-foreground shadow-sm"
                                    : "text-muted-foreground hover:text-foreground"
                            )}
                        >
                            नेपाली
                        </button>
                    </div>
                )}

                {(!collapsed || isMobile) && merchantEmail && (
                    <div className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-secondary/70 border border-border/70">
                        <div className="min-w-0">
                            <p className="text-xs font-semibold text-foreground truncate">
                                {merchantName}
                            </p>
                            <p className="text-[11px] text-muted-foreground truncate">
                                {merchantEmail}
                            </p>
                        </div>
                        <button
                            type="button"
                            disabled={signingOut}
                            onClick={handleSignOut}
                            aria-label="Sign out"
                            title="Sign out"
                            className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-white transition-colors shrink-0 disabled:opacity-50"
                        >
                            {signingOut ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                                <LogOut className="w-3.5 h-3.5" />
                            )}
                        </button>
                    </div>
                )}
            </div>
        </div>
    );

    return (
        <>
            {/* Mobile Trigger */}
            {!hideMobileChrome && (
                <div className="md:hidden fixed top-3.5 left-4 z-50 print:hidden">
                    <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
                        <SheetTrigger asChild>
                            <Button
                                variant="outline"
                                size="icon"
                                aria-label="Open navigation menu"
                                className="bg-white/95 backdrop-blur-sm border-border shadow-sm h-9 w-9"
                            >
                                <Menu className="w-4 h-4 text-foreground" />
                            </Button>
                        </SheetTrigger>
                        <SheetContent side="left" className="p-0 w-72 bg-sidebar">
                            <SidebarContent isMobile={true} />
                        </SheetContent>
                    </Sheet>
                </div>
            )}

            {/* Mobile Bottom Navigation Bar (thumb-friendly for phone-first shopkeepers) */}
            {!hideMobileChrome && (
            <nav
                aria-label={t("Mobile navigation", "मोबाइल नेभिगेसन")}
                className="md:hidden fixed bottom-0 inset-x-0 z-40 min-h-[68px] pb-[env(safe-area-inset-bottom)] bg-card/95 backdrop-blur-md border-t border-border px-1 grid grid-cols-5 items-center print:hidden"
            >
                {[
                    {
                        icon: LayoutDashboard,
                        label: t("Home", "होम"),
                        path: "/dashboard",
                        badge: 0,
                    },
                    {
                        icon: MessageSquare,
                        label: t("Chats", "च्याट"),
                        path: "/whatsapp-orders",
                        badge: counts.whatsapp,
                    },
                ].map((item) => {
                    const isActive = activePath === item.path;
                    return (
                        <button
                            key={item.path}
                            type="button"
                            onClick={() => navigate(item.path)}
                            className={cn(
                                "relative flex flex-col items-center justify-center gap-1 py-2 text-[11px] leading-tight font-medium transition-colors",
                                isActive
                                    ? "text-primary font-semibold"
                                    : "text-muted-foreground"
                            )}
                        >
                            <span className="relative">
                                <item.icon className="w-5 h-5" />
                                {item.badge > 0 && (
                                    <span className="absolute -top-1.5 -right-2 min-w-[16px] h-4 px-1 rounded-full bg-primary text-primary-foreground text-[10px] font-mono leading-4 text-center tabular-nums">
                                        {item.badge}
                                    </span>
                                )}
                            </span>
                            <span className="truncate max-w-full leading-tight">{item.label}</span>
                        </button>
                    );
                })}

                {/* Centered Voice Mic CTA */}
                <button
                    type="button"
                    aria-label={t("Speak to shop", "बोलेर चलाउनुहोस्")}
                    onClick={() => openVoiceAssistant(false)}
                    className="flex flex-col items-center justify-center gap-1 py-1.5"
                >
                    <span className="-mt-6 w-12 h-12 rounded-full bg-primary text-primary-foreground shadow-md flex items-center justify-center active:scale-95 transition-transform ring-4 ring-background">
                        <Mic className="w-5 h-5" />
                    </span>
                    <span className="text-[10px] font-semibold text-primary leading-tight">
                        {t("Speak", "बोल्नुहोस्")}
                    </span>
                </button>

                {[
                    {
                        icon: Package,
                        label: t("Stock", "सामान"),
                        path: "/inventory",
                        badge: counts.inventory,
                    },
                    {
                        icon: Receipt,
                        label: t("Bills", "बिल"),
                        path: "/chat/payments",
                        badge: counts.orders,
                    },
                ].map((item) => {
                    const isActive = activePath === item.path;
                    return (
                        <button
                            key={item.path}
                            type="button"
                            onClick={() => navigate(item.path)}
                            className={cn(
                                "relative flex flex-col items-center justify-center gap-1 py-2 text-[11px] leading-tight font-medium transition-colors",
                                isActive
                                    ? "text-primary font-semibold"
                                    : "text-muted-foreground"
                            )}
                        >
                            <span className="relative">
                                <item.icon className="w-5 h-5" />
                                {item.badge > 0 && (
                                    <span className="absolute -top-1.5 -right-2 min-w-[16px] h-4 px-1 rounded-full bg-amber-600 text-white text-[10px] font-mono leading-4 text-center tabular-nums">
                                        {item.badge}
                                    </span>
                                )}
                            </span>
                            <span className="truncate max-w-full leading-tight">{item.label}</span>
                        </button>
                    );
                })}
            </nav>
            )}

            {/* Desktop Sidebar */}
            <aside
                className={cn(
                    "hidden md:flex bg-sidebar border-r border-border/80 transition-all duration-200 flex-col shrink-0 print:hidden",
                    collapsed ? "w-16" : "w-[248px]"
                )}
            >
                <SidebarContent />
            </aside>
        </>
    );
}
