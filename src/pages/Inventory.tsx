import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import ChatSidebar from "@/components/ChatSidebar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select";
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from "@/components/ui/table";
import CombosSection from "@/components/inventory/CombosSection";
import {
    businessProfileApi,
    whatsappOrdersApi,
    type AddItemDraft,
    type AddItemMissingField,
    type ComboBundleRecord,
    type InventoryItem,
    type InventorySellMode,
    type StockDemandSuggestion,
    type StockPolicy,
} from "@/lib/api";
import { estimateStockCoverDays } from "@/lib/growth-recommendations";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import {
    Camera,
    Check,
    Download,
    Loader2,
    Megaphone,
    Minus,
    Package,
    Pencil,
    Plus,
    RefreshCw,
    Search,
    Sparkles,
    Trash2,
} from "lucide-react";

type InventoryStatusFilter =
    | "all"
    | "out_of_stock"
    | "restock"
    | "healthy"
    | "slow";

export default function Inventory() {
    const navigate = useNavigate();
    const [searchParams, setSearchParams] = useSearchParams();
    const { toast } = useToast();

    const activeSection: "products" | "combos" =
        searchParams.get("tab") === "combos" ? "combos" : "products";
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [currency, setCurrency] = useState("NPR");
    const [inventory, setInventory] = useState<InventoryItem[]>([]);
    const [combos, setCombos] = useState<ComboBundleRecord[]>([]);
    const [createComboRequested, setCreateComboRequested] = useState(false);
    const [suggestions, setSuggestions] = useState<StockDemandSuggestion[]>([]);
    const [searchQuery, setSearchQuery] = useState("");
    const [statusFilter, setStatusFilter] =
        useState<InventoryStatusFilter>("all");
    const [busyId, setBusyId] = useState<string | null>(null);
    const [inlineEditId, setInlineEditId] = useState<string | null>(null);
    const [inlineQtyDraft, setInlineQtyDraft] = useState("");

    // Add / Edit Product Modal
    const [modalOpen, setModalOpen] = useState(false);
    const [editingItemId, setEditingItemId] = useState<string | null>(null);
    const [skuName, setSkuName] = useState("");
    const [skuUnit, setSkuUnit] = useState("kg");
    const [skuPrice, setSkuPrice] = useState("");
    const [skuStock, setSkuStock] = useState("");
    const [skuThreshold, setSkuThreshold] = useState("6");
    const [skuSellMode, setSkuSellMode] = useState<InventorySellMode>("loose");
    const [skuPackSizes, setSkuPackSizes] = useState("");
    const [skuImageUrl, setSkuImageUrl] = useState("");
    const [enhancingPhoto, setEnhancingPhoto] = useState(false);
    const [savingSku, setSavingSku] = useState(false);
    const [guidedAddMode, setGuidedAddMode] = useState(false);
    const [guidedMissing, setGuidedMissing] = useState<AddItemMissingField[]>([]);

    // Delete Confirmation Modal
    const [itemToDelete, setItemToDelete] = useState<InventoryItem | null>(
        null
    );
    const [deletingSku, setDeletingSku] = useState(false);

    const loadInventory = useCallback(
        async (isRefresh = false) => {
            try {
                if (isRefresh) setRefreshing(true);
                const [data, profileRes] = await Promise.all([
                    whatsappOrdersApi.getWorkspace(),
                    businessProfileApi.get().catch(() => null),
                ]);
                setInventory(data.inventory);
                setCombos(data.combos ?? []);
                setSuggestions(data.suggestions);
                if (profileRes?.profile?.currency) {
                    setCurrency(profileRes.profile.currency);
                }
            } catch {
                toast({
                    title: "Could not load inventory",
                    description: "Please refresh and try again.",
                    variant: "destructive",
                });
            } finally {
                setLoading(false);
                setRefreshing(false);
            }
        },
        [toast]
    );

    useEffect(() => {
        loadInventory();
        const refreshHandler = () => {
            void loadInventory(false);
        };
        window.addEventListener("merchanthq:workspace-updated", refreshHandler);
        return () => {
            window.removeEventListener(
                "merchanthq:workspace-updated",
                refreshHandler
            );
        };
    }, [loadInventory]);

    const suggestionMap = useMemo(
        () => new Map(suggestions.map((s) => [s.item_id, s])),
        [suggestions]
    );

    const summary = useMemo(() => {
        const totalValue = inventory.reduce(
            (s, i) => s + Math.max(0, i.stock_qty) * Math.max(0, i.price),
            0
        );
        const outOfStock = inventory.filter(
            (i) => i.stock_policy !== "discontinue" && i.stock_qty <= 0
        ).length;
        const restockNeeded = inventory.filter(
            (i) =>
                i.stock_policy !== "discontinue" &&
                i.stock_qty <= i.low_stock_threshold
        ).length;
        const slowOrStopped = inventory.filter((i) => {
            const tag = suggestionMap.get(i.id)?.decision_tag;
            return tag === "reduce_or_drop" || tag === "discontinued";
        }).length;
        return {
            totalValue,
            totalSkus: inventory.length,
            outOfStock,
            restockNeeded,
            slowOrStopped,
        };
    }, [inventory, suggestionMap]);

    const filteredItems = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        return inventory.filter((item) => {
            const sug = suggestionMap.get(item.id);
            const tag = sug?.decision_tag;
            const isOutOfStock =
                item.stock_policy !== "discontinue" && item.stock_qty <= 0;
            const needsRestock =
                item.stock_policy !== "discontinue" &&
                item.stock_qty <= item.low_stock_threshold;
            const isSlow = tag === "reduce_or_drop" || tag === "discontinued";

            if (statusFilter === "out_of_stock" && !isOutOfStock) return false;
            if (statusFilter === "restock" && !needsRestock) return false;
            if (statusFilter === "slow" && !isSlow) return false;
            if (statusFilter === "healthy" && (needsRestock || isSlow))
                return false;

            if (!q) return true;
            return (
                item.name.toLowerCase().includes(q) ||
                item.unit.toLowerCase().includes(q) ||
                (item.pack_sizes ?? []).some((p) =>
                    p.toLowerCase().includes(q)
                )
            );
        });
    }, [inventory, suggestionMap, statusFilter, searchQuery]);

    const handleAdjustStock = async (
        item: InventoryItem,
        opts: { delta?: number; stock_qty?: number; stock_policy?: StockPolicy }
    ) => {
        setBusyId(item.id);
        try {
            const res = await whatsappOrdersApi.adjustStock(item.id, opts);
            setInventory((prev) =>
                prev.map((i) => (i.id === res.item.id ? res.item : i))
            );
            setSuggestions(res.suggestions);
            window.dispatchEvent(new CustomEvent("merchanthq:workspace-updated"));
            toast({
                title: `${res.item.name} updated`,
                description: opts.stock_policy
                    ? `Policy set to ${opts.stock_policy.replace("_", " ")}`
                    : `Stock is now ${res.item.stock_qty} ${res.item.unit}`,
            });
        } catch {
            toast({
                title: "Update failed",
                variant: "destructive",
            });
        } finally {
            setBusyId(null);
        }
    };

    const commitInlineStockEdit = async (item: InventoryItem) => {
        const parsed = Number(inlineQtyDraft);
        setInlineEditId(null);
        if (!Number.isFinite(parsed) || parsed < 0) return;
        const rounded = Math.round(parsed * 1000) / 1000;
        if (Math.abs(rounded - item.stock_qty) < 0.0001) return;
        await handleAdjustStock(item, { stock_qty: rounded });
    };

    const handleExportInventoryCsv = () => {
        if (filteredItems.length === 0) {
            toast({
                title: "Nothing to export",
                description: "No matching products in the current view.",
            });
            return;
        }
        const escapeCell = (v: string | number) => {
            const s = String(v ?? "");
            return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
        };
        const header = [
            "Product",
            "Unit",
            `Price (${currency})`,
            "On Hand",
            "Low Stock Alert",
            "Selling Mode",
            "Pack Sizes",
            "Stock Policy",
        ];
        const lines = [
            header.join(","),
            ...filteredItems.map((i) =>
                [
                    i.name,
                    i.unit,
                    i.price,
                    i.stock_qty,
                    i.low_stock_threshold,
                    i.sell_mode === "fixed_packs" ? "Fixed Packets" : "Loose",
                    (i.pack_sizes ?? []).join(" / "),
                    i.stock_policy || "auto",
                ]
                    .map(escapeCell)
                    .join(",")
            ),
        ];
        const blob = new Blob([lines.join("\n")], {
            type: "text/csv;charset=utf-8;",
        });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `merchanthq-inventory-${new Date().toISOString().slice(0, 10)}.csv`;
        link.click();
        URL.revokeObjectURL(url);
        toast({
            title: "Inventory CSV downloaded",
            description: `Exported ${filteredItems.length} SKUs.`,
        });
    };

    const openEditModal = useCallback((item?: InventoryItem) => {
        if (item) {
            setEditingItemId(item.id);
            setSkuName(item.name);
            setSkuUnit(item.unit);
            setSkuPrice(String(item.price));
            setSkuStock(String(item.stock_qty));
            setSkuThreshold(String(item.low_stock_threshold));
            setSkuSellMode(
                item.sell_mode === "fixed_packs" ? "fixed_packs" : "loose"
            );
            setSkuPackSizes((item.pack_sizes ?? []).join(", "));
            setSkuImageUrl(item.image_url ?? "");
        } else {
            setEditingItemId(null);
            setSkuName("");
            setSkuUnit("kg");
            setSkuPrice("");
            setSkuStock("");
            setSkuThreshold("6");
            setSkuSellMode("loose");
            setSkuPackSizes("");
            setSkuImageUrl("");
        }
        setModalOpen(true);
    }, []);

    useEffect(() => {
        if (searchParams.get("action") === "new-sku") {
            openEditModal();
            const next = new URLSearchParams(searchParams);
            next.delete("action");
            setSearchParams(next, { replace: true });
            return;
        }
        const editId = searchParams.get("edit");
        if (editId && inventory.length > 0) {
            const matched = inventory.find((i) => i.id === editId);
            if (matched) {
                openEditModal(matched);
            }
            const next = new URLSearchParams(searchParams);
            next.delete("edit");
            setSearchParams(next, { replace: true });
        }
    }, [searchParams, setSearchParams, openEditModal, inventory]);

    const applyAddItemDraft = useCallback(
        (draft: AddItemDraft, openFresh: boolean, missing?: AddItemMissingField[]) => {
            if (openFresh) {
                setEditingItemId(null);
                setSkuName(draft.name ?? "");
                setSkuUnit(draft.unit ?? "pcs");
                setSkuPrice(draft.price !== undefined && draft.price > 0 ? String(draft.price) : "");
                setSkuStock(
                    draft.stock_qty !== undefined && draft.stock_qty >= 0
                        ? String(draft.stock_qty)
                        : ""
                );
                setSkuThreshold(
                    draft.low_stock_threshold !== undefined && draft.low_stock_threshold >= 0
                        ? String(draft.low_stock_threshold)
                        : "6"
                );
                setSkuSellMode(draft.sell_mode === "fixed_packs" ? "fixed_packs" : "loose");
                setSkuPackSizes((draft.pack_sizes ?? []).join(", "));
                setSkuImageUrl(draft.image_url ?? "");
                setModalOpen(true);
            } else {
                if (draft.name !== undefined) setSkuName(draft.name);
                if (draft.unit !== undefined) setSkuUnit(draft.unit);
                if (draft.price !== undefined && draft.price > 0) setSkuPrice(String(draft.price));
                if (draft.stock_qty !== undefined && draft.stock_qty >= 0) {
                    setSkuStock(String(draft.stock_qty));
                }
                if (draft.low_stock_threshold !== undefined && draft.low_stock_threshold >= 0) {
                    setSkuThreshold(String(draft.low_stock_threshold));
                }
                if (draft.sell_mode === "fixed_packs" || draft.sell_mode === "loose") {
                    setSkuSellMode(draft.sell_mode);
                }
                if (Array.isArray(draft.pack_sizes) && draft.pack_sizes.length > 0) {
                    setSkuPackSizes(draft.pack_sizes.join(", "));
                }
                if (draft.image_url) setSkuImageUrl(draft.image_url);
                setModalOpen(true);
            }
            setGuidedAddMode(true);
            setGuidedMissing(missing ?? []);
        },
        []
    );

    const submitProductSave = useCallback(
        async (overrideDraft?: AddItemDraft) => {
            const nameVal = (overrideDraft?.name ?? skuName).trim();
            const unitVal = (overrideDraft?.unit ?? skuUnit).trim() || "pcs";
            const priceNum =
                overrideDraft?.price !== undefined ? Number(overrideDraft.price) : Number(skuPrice);
            const stockNum =
                overrideDraft?.stock_qty !== undefined
                    ? Number(overrideDraft.stock_qty)
                    : Number(skuStock);
            const thresholdNum =
                overrideDraft?.low_stock_threshold !== undefined
                    ? Number(overrideDraft.low_stock_threshold)
                    : Number(skuThreshold);
            const sellModeVal = overrideDraft?.sell_mode ?? skuSellMode;
            const packSizesRaw =
                overrideDraft?.pack_sizes && overrideDraft.pack_sizes.length > 0
                    ? overrideDraft.pack_sizes
                    : skuPackSizes
                          .split(",")
                          .map((s) => s.trim())
                          .filter(Boolean);
            const imageVal = overrideDraft?.image_url ?? skuImageUrl;

            if (!nameVal || !Number.isFinite(priceNum) || priceNum <= 0) {
                toast({
                    title: "Check product details",
                    description: `Enter a product or service name and positive ${currency} price.`,
                    variant: "destructive",
                });
                return false;
            }
            const parsedPacks = sellModeVal === "fixed_packs" ? packSizesRaw : [];
            setSavingSku(true);
            try {
                const res = await whatsappOrdersApi.upsertInventoryItem({
                    id: editingItemId ?? undefined,
                    name: nameVal,
                    unit: unitVal,
                    price: priceNum,
                    stock_qty: Number.isFinite(stockNum) ? Math.max(0, stockNum) : 0,
                    low_stock_threshold: Number.isFinite(thresholdNum)
                        ? Math.max(0, thresholdNum)
                        : 6,
                    sell_mode: sellModeVal,
                    pack_sizes: parsedPacks,
                    ...(imageVal ? { image_url: imageVal } : {}),
                });
                setInventory((prev) => {
                    const exists = prev.some((i) => i.id === res.item.id);
                    return exists
                        ? prev.map((i) => (i.id === res.item.id ? res.item : i))
                        : [res.item, ...prev];
                });
                setSuggestions(res.suggestions);
                setModalOpen(false);
                setEditingItemId(null);
                setGuidedAddMode(false);
                setGuidedMissing([]);
                window.dispatchEvent(new CustomEvent("merchanthq:workspace-updated"));
                window.dispatchEvent(
                    new CustomEvent("merchanthq:add-item-closed", {
                        detail: { saved: true, item: res.item },
                    })
                );
                toast({
                    title: editingItemId ? "Product updated" : "Product saved",
                    description: `${res.item.name} · ${currency} ${res.item.price}/${res.item.unit}`,
                });
                return true;
            } catch {
                toast({
                    title: "Could not save product",
                    variant: "destructive",
                });
                return false;
            } finally {
                setSavingSku(false);
            }
        },
        [
            currency,
            editingItemId,
            skuImageUrl,
            skuName,
            skuPackSizes,
            skuPrice,
            skuSellMode,
            skuStock,
            skuThreshold,
            skuUnit,
            toast,
        ]
    );

    const handleSaveProduct = async (e: React.FormEvent) => {
        e.preventDefault();
        await submitProductSave();
    };

    // Consume pending voice/camera Add-Item draft from sessionStorage on mount or custom events
    useEffect(() => {
        const consumePendingDraft = () => {
            try {
                const raw = sessionStorage.getItem("merchanthq:pending-add-item");
                if (!raw) return;
                sessionStorage.removeItem("merchanthq:pending-add-item");
                const parsed = JSON.parse(raw) as {
                    draft?: AddItemDraft;
                    missingFields?: AddItemMissingField[];
                };
                if (parsed?.draft) {
                    applyAddItemDraft(parsed.draft, true, parsed.missingFields);
                }
            } catch {
                // ignore malformed session draft
            }
        };
        consumePendingDraft();

        const onOpenAdd = (e: Event) => {
            const detail = (
                e as CustomEvent<{
                    draft?: AddItemDraft;
                    missingFields?: AddItemMissingField[];
                }>
            ).detail;
            try {
                sessionStorage.removeItem("merchanthq:pending-add-item");
            } catch {
                // ignore
            }
            if (detail?.draft) {
                applyAddItemDraft(detail.draft, true, detail.missingFields);
            }
        };

        const onPatchAdd = (e: Event) => {
            const detail = (
                e as CustomEvent<{
                    draft?: AddItemDraft;
                    missingFields?: AddItemMissingField[];
                }>
            ).detail;
            if (detail?.draft) {
                applyAddItemDraft(detail.draft, false, detail.missingFields);
            }
        };

        const onSaveAdd = (e: Event) => {
            const detail = (e as CustomEvent<{ draft?: AddItemDraft }>).detail;
            void submitProductSave(detail?.draft);
        };

        const onCancelAdd = () => {
            setModalOpen(false);
            setEditingItemId(null);
            setGuidedAddMode(false);
            setGuidedMissing([]);
            window.dispatchEvent(
                new CustomEvent("merchanthq:add-item-closed", {
                    detail: { saved: false },
                })
            );
        };

        window.addEventListener("merchanthq:open-add-item", onOpenAdd);
        window.addEventListener("merchanthq:patch-add-item", onPatchAdd);
        window.addEventListener("merchanthq:save-add-item", onSaveAdd);
        window.addEventListener("merchanthq:cancel-add-item", onCancelAdd);
        return () => {
            window.removeEventListener("merchanthq:open-add-item", onOpenAdd);
            window.removeEventListener("merchanthq:patch-add-item", onPatchAdd);
            window.removeEventListener("merchanthq:save-add-item", onSaveAdd);
            window.removeEventListener("merchanthq:cancel-add-item", onCancelAdd);
        };
    }, [applyAddItemDraft, submitProductSave]);

    const confirmDeleteItem = async () => {
        if (!itemToDelete) return;
        setDeletingSku(true);
        try {
            const res = await whatsappOrdersApi.deleteInventoryItem(
                itemToDelete.id
            );
            setInventory((prev) =>
                prev.filter((i) => i.id !== itemToDelete.id)
            );
            setSuggestions(res.suggestions);
            window.dispatchEvent(new CustomEvent("merchanthq:workspace-updated"));
            toast({
                title: `${itemToDelete.name} removed`,
                description: "Catalog and demand signals updated.",
            });
            setItemToDelete(null);
        } catch {
            toast({
                title: "Delete failed",
                description: "Could not delete inventory SKU.",
                variant: "destructive",
            });
        } finally {
            setDeletingSku(false);
        }
    };

    const handleProductPhotoPick = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        if (!file.type.startsWith("image/")) {
            toast({ title: "Please pick an image file", variant: "destructive" });
            return;
        }
        if (file.size > 4.5 * 1024 * 1024) {
            toast({ title: "Photo too large (max 4.5 MB)", variant: "destructive" });
            return;
        }
        const reader = new FileReader();
        reader.onload = () => {
            if (typeof reader.result === "string") {
                setSkuImageUrl(reader.result);
                toast({
                    title: "Photo captured",
                    description: "Tap Enhance with AI to make it look studio-clean for WhatsApp.",
                });
            }
        };
        reader.readAsDataURL(file);
        e.target.value = "";
    };

    const handleEnhanceProductPhoto = async () => {
        const cleanName = skuName.trim();
        if (!cleanName) {
            toast({
                title: "Enter product name first",
                description: "AI uses the product name and photo to clean it up.",
                variant: "destructive",
            });
            return;
        }
        setEnhancingPhoto(true);
        try {
            const res = await whatsappOrdersApi.enhanceProductPhoto({
                itemId: editingItemId ?? undefined,
                productName: cleanName,
                imageBase64: skuImageUrl.startsWith("data:image/") ? skuImageUrl : undefined,
            });
            setSkuImageUrl(res.image_url);
            if (res.item) {
                setInventory((prev) =>
                    prev.map((i) => (i.id === res.item!.id ? res.item! : i))
                );
            }
            toast({
                title: "Product photo enhanced",
                description: "Saved & ready to send automatically on WhatsApp.",
            });
        } catch (err: unknown) {
            const msg =
                (err as { response?: { data?: { detail?: string } } })?.response?.data
                    ?.detail ||
                "Add CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN to .env to enable AI photo enhancement.";
            toast({
                title: "Could not enhance photo",
                description: msg,
                variant: "destructive",
            });
        } finally {
            setEnhancingPhoto(false);
        }
    };

    return (
        <div className="flex h-screen w-full bg-background">
            <ChatSidebar currentPath="/inventory" />

            <main className="flex-1 overflow-y-auto px-4 py-4 pt-16 pb-24 md:p-8 md:pb-8">
                <div className="max-w-5xl mx-auto space-y-5">
                    <header className="flex items-center justify-between gap-3">
                        <h1 className="text-2xl font-bold tracking-tight text-foreground">
                            Stock
                        </h1>

                        <div className="flex items-center gap-2 shrink-0">
                            {activeSection === "products" && (
                                <Button
                                    variant="outline"
                                    size="icon"
                                    onClick={handleExportInventoryCsv}
                                    aria-label="Export CSV"
                                    title="Export CSV"
                                    className="bg-card border-border h-9 w-9"
                                >
                                    <Download className="w-4 h-4 text-muted-foreground" />
                                </Button>
                            )}
                            {activeSection === "products" ? (
                                <Button
                                    size="sm"
                                    onClick={() => openEditModal()}
                                    className="whitespace-nowrap gap-1.5 h-9 px-3.5"
                                >
                                    <Plus className="w-4 h-4" />
                                    Add Item
                                </Button>
                            ) : (
                                <Button
                                    size="sm"
                                    onClick={() => setCreateComboRequested(true)}
                                    disabled={inventory.length < 2}
                                    className="whitespace-nowrap gap-1.5 h-9 px-3.5"
                                >
                                    <Plus className="w-4 h-4" />
                                    New Combo
                                </Button>
                            )}
                        </div>
                    </header>

                    {/* Clean 2-tab Section Switcher */}
                    <div
                        role="tablist"
                        aria-label="Stock sections"
                        className="grid grid-cols-2 sm:inline-flex sm:w-fit items-center gap-1 p-1 bg-secondary rounded-xl"
                    >
                        <button
                            type="button"
                            role="tab"
                            aria-selected={activeSection === "products"}
                            onClick={() => setSearchParams({})}
                            className={cn(
                                "px-4 py-2 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap",
                                activeSection === "products"
                                    ? "bg-card text-foreground shadow-sm"
                                    : "text-muted-foreground hover:text-foreground"
                            )}
                        >
                            Items ({summary.totalSkus})
                        </button>
                        <button
                            type="button"
                            role="tab"
                            aria-selected={activeSection === "combos"}
                            onClick={() => setSearchParams({ tab: "combos" })}
                            className={cn(
                                "px-4 py-2 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap",
                                activeSection === "combos"
                                    ? "bg-card text-foreground shadow-sm"
                                    : "text-muted-foreground hover:text-foreground"
                            )}
                        >
                            Combos ({combos.length})
                        </button>
                    </div>

                    {activeSection === "combos" ? (
                        <CombosSection
                            combos={combos}
                            inventory={inventory}
                            currency={currency}
                            onCombosChange={setCombos}
                            createModalOpen={createComboRequested}
                            onCreateModalOpenChange={setCreateComboRequested}
                        />
                    ) : (
                        <>
                    {/* Clean 3-Card Summary */}
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                        <div className="col-span-2 sm:col-span-1 rounded-xl bg-card border border-border px-4 py-3.5">
                            <p className="text-xs font-medium text-muted-foreground">
                                Stock Value
                            </p>
                            <p className="text-xl sm:text-2xl font-bold text-foreground mt-1 font-mono tabular-nums">
                                {currency} {summary.totalValue.toLocaleString()}
                            </p>
                        </div>
                        <div className="rounded-xl bg-card border border-border px-4 py-3.5">
                            <p className="text-xs font-medium text-muted-foreground">
                                Total Items
                            </p>
                            <p className="text-xl sm:text-2xl font-bold text-foreground mt-1 font-mono tabular-nums">
                                {summary.totalSkus}
                            </p>
                        </div>
                        <div className="rounded-xl bg-card border border-border px-4 py-3.5">
                            <p className="text-xs font-medium text-muted-foreground">
                                Low Stock
                            </p>
                            <p className="text-xl sm:text-2xl font-bold text-amber-700 mt-1 font-mono tabular-nums">
                                {summary.restockNeeded}
                            </p>
                        </div>
                    </div>

                    {/* Filters & Table */}
                    <div className="rounded-xl bg-card border border-border overflow-hidden">
                        <div className="p-3.5 border-b border-border/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                            <div
                                role="tablist"
                                aria-label="Inventory status filter"
                                className="flex items-center gap-1 p-1 bg-secondary rounded-lg overflow-x-auto max-w-full"
                            >
                                {(
                                    [
                                        { key: "all", label: `All (${summary.totalSkus})` },
                                        { key: "restock", label: `Low (${summary.restockNeeded})` },
                                        { key: "out_of_stock", label: `Empty (${summary.outOfStock})` },
                                        { key: "healthy", label: "Good" },
                                    ] as const
                                ).map((tab) => (
                                    <button
                                        key={tab.key}
                                        type="button"
                                        role="tab"
                                        aria-selected={statusFilter === tab.key}
                                        onClick={() => setStatusFilter(tab.key)}
                                        className={cn(
                                            "px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0",
                                            statusFilter === tab.key
                                                ? "bg-card text-foreground shadow-sm"
                                                : "text-muted-foreground hover:text-foreground"
                                        )}
                                    >
                                        {tab.label}
                                    </button>
                                ))}
                            </div>

                            <div className="relative w-full sm:w-64">
                                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                                <Input
                                    value={searchQuery}
                                    onChange={(e) =>
                                        setSearchQuery(e.target.value)
                                    }
                                    placeholder="Search SKU name..."
                                    aria-label="Search inventory SKUs"
                                    className="pl-9 h-9 bg-slate-50 border-slate-200"
                                />
                            </div>
                        </div>

                        {loading ? (
                            <div className="p-12 flex items-center justify-center gap-2 text-slate-500">
                                <Loader2 className="w-5 h-5 animate-spin text-primary" />
                                <span className="text-sm">
                                    Loading inventory...
                                </span>
                            </div>
                        ) : inventory.length === 0 ? (
                            <div className="p-12 text-center space-y-3">
                                <Package className="w-10 h-10 text-slate-300 mx-auto" />
                                <div className="space-y-1">
                                    <p className="text-sm font-semibold text-slate-800">
                                        Your catalog is empty
                                    </p>
                                    <p className="text-xs text-slate-500 max-w-md mx-auto">
                                        Add your own products or services, scan your business website with AI, or load a starter kit for your industry.
                                    </p>
                                </div>
                                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                                    <Button
                                        size="sm"
                                        onClick={() => openEditModal()}
                                        className="gap-1.5"
                                    >
                                        <Plus className="w-4 h-4" />
                                        Add First Product
                                    </Button>
                                    <Button
                                        variant="outline"
                                        size="sm"
                                        onClick={() =>
                                            window.dispatchEvent(
                                                new CustomEvent(
                                                    "merchanthq:open-business-setup"
                                                )
                                            )
                                        }
                                    >
                                        Import from Website / Setup
                                    </Button>
                                </div>
                            </div>
                        ) : filteredItems.length === 0 ? (
                            <div className="p-12 text-center space-y-3">
                                <Package className="w-10 h-10 text-slate-300 mx-auto" />
                                <p className="text-sm font-medium text-slate-700">
                                    No matching products found
                                </p>
                                <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => {
                                        setStatusFilter("all");
                                        setSearchQuery("");
                                    }}
                                >
                                    Reset filters
                                </Button>
                            </div>
                        ) : (
                            <>
                            {/* Clean Mobile Card List (no cramped 3-column table wrapping!) */}
                            <div className="md:hidden divide-y divide-border/70">
                                {filteredItems.map((item) => {
                                    const isBusy = busyId === item.id;
                                    const isLow =
                                        item.stock_policy !== "discontinue" &&
                                        item.stock_qty <= item.low_stock_threshold;
                                    return (
                                        <div
                                            key={item.id}
                                            className="px-3.5 py-3 flex items-center gap-3"
                                        >
                                            <button
                                                type="button"
                                                onClick={() => openEditModal(item)}
                                                className="flex items-center gap-3 min-w-0 flex-1 text-left"
                                            >
                                                {item.image_url ? (
                                                    <img
                                                        src={item.image_url}
                                                        alt={item.name}
                                                        className="w-12 h-12 rounded-xl object-cover border border-border shrink-0"
                                                    />
                                                ) : (
                                                    <span className="w-12 h-12 rounded-xl bg-secondary border border-border/80 flex items-center justify-center shrink-0">
                                                        <Package className="w-5 h-5 text-muted-foreground" />
                                                    </span>
                                                )}
                                                <div className="min-w-0 flex-1">
                                                    <p className="text-[15px] font-semibold text-foreground truncate leading-snug">
                                                        {item.name}
                                                    </p>
                                                    <p className="text-xs text-muted-foreground truncate mt-0.5 tabular-nums">
                                                        {currency} {item.price.toLocaleString()}/{item.unit} · alert {item.low_stock_threshold}
                                                    </p>
                                                </div>
                                            </button>

                                            <div className="flex flex-col items-end gap-1.5 shrink-0">
                                                <span
                                                    className={cn(
                                                        "text-sm font-bold font-mono tabular-nums whitespace-nowrap",
                                                        item.stock_qty <= 0
                                                            ? "text-red-600"
                                                            : isLow
                                                              ? "text-amber-700"
                                                              : "text-emerald-700"
                                                    )}
                                                >
                                                    {item.stock_qty} {item.unit}
                                                </span>
                                                <div className="inline-flex items-center gap-1">
                                                    <button
                                                        type="button"
                                                        disabled={isBusy || item.stock_qty <= 0}
                                                        aria-label={`Decrease ${item.name}`}
                                                        onClick={() =>
                                                            handleAdjustStock(item, { delta: -1 })
                                                        }
                                                        className="h-7 w-7 rounded-full border border-border bg-background flex items-center justify-center text-foreground disabled:opacity-35 active:scale-95 transition-transform"
                                                    >
                                                        <Minus className="w-3.5 h-3.5" />
                                                    </button>
                                                    <button
                                                        type="button"
                                                        disabled={isBusy}
                                                        aria-label={`Increase ${item.name}`}
                                                        onClick={() =>
                                                            handleAdjustStock(item, { delta: 1 })
                                                        }
                                                        className="h-7 w-7 rounded-full border border-primary/30 bg-primary/10 text-primary flex items-center justify-center disabled:opacity-35 active:scale-95 transition-transform"
                                                    >
                                                        {isBusy ? (
                                                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                                        ) : (
                                                            <Plus className="w-3.5 h-3.5" />
                                                        )}
                                                    </button>
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>

                            <div className="hidden md:block overflow-x-auto">
                                <Table>
                                    <TableHeader>
                                        <TableRow className="bg-slate-50/70 hover:bg-slate-50/70">
                                            <TableHead className="text-xs font-semibold text-slate-500">
                                                Product
                                            </TableHead>
                                            <TableHead className="text-right text-xs font-semibold text-slate-500">
                                                Unit Price
                                            </TableHead>
                                            <TableHead className="text-right text-xs font-semibold text-slate-500">
                                                On Hand
                                            </TableHead>
                                            <TableHead className="text-right text-xs font-semibold text-slate-500">
                                                Cover
                                            </TableHead>
                                            <TableHead className="text-xs font-semibold text-slate-500">
                                                Stock Policy
                                            </TableHead>
                                            <TableHead className="text-right text-xs font-semibold text-slate-500">
                                                Adjust &amp; Promote
                                            </TableHead>
                                        </TableRow>
                                    </TableHeader>
                                    <TableBody>
                                        {filteredItems.map((item) => {
                                            const isBusy = busyId === item.id;
                                            const cover =
                                                estimateStockCoverDays(item);
                                            const isLow =
                                                item.stock_policy !==
                                                    "discontinue" &&
                                                item.stock_qty <=
                                                    item.low_stock_threshold;
                                            return (
                                                <TableRow
                                                    key={item.id}
                                                    className="hover:bg-slate-50/60"
                                                >
                                                    <TableCell>
                                                        <button
                                                            type="button"
                                                            onClick={() =>
                                                                openEditModal(
                                                                    item
                                                                )
                                                            }
                                                            className="text-left font-medium text-foreground hover:text-primary flex items-center gap-2.5"
                                                        >
                                                            {item.image_url ? (
                                                                <img
                                                                    src={item.image_url}
                                                                    alt={item.name}
                                                                    className="w-9 h-9 rounded-lg object-cover border border-border shrink-0"
                                                                />
                                                            ) : (
                                                                <span className="w-9 h-9 rounded-lg bg-secondary border border-border flex items-center justify-center shrink-0">
                                                                    <Package className="w-4 h-4 text-muted-foreground" />
                                                                </span>
                                                            )}
                                                            <span>
                                                                <span>{item.name}</span>
                                                                <span className="block text-xs font-normal text-muted-foreground">
                                                                    {item.image_url
                                                                        ? "WhatsApp photo ready · "
                                                                        : ""}
                                                                    {item.sell_mode === "fixed_packs"
                                                                        ? `Packs: ${item.pack_sizes?.length ? item.pack_sizes.join(", ") : `1 ${item.unit}`}`
                                                                        : "Loose"}{" "}
                                                                    · alert {item.low_stock_threshold} {item.unit}
                                                                </span>
                                                            </span>
                                                        </button>
                                                    </TableCell>
                                                    <TableCell className="text-right font-mono text-sm tabular-nums text-slate-800">
                                                        {currency}{" "}
                                                        {item.price.toLocaleString()}
                                                        /{item.unit}
                                                    </TableCell>
                                                    <TableCell className="text-right">
                                                        {inlineEditId === item.id ? (
                                                            <div className="inline-flex items-center justify-end gap-1">
                                                                <Input
                                                                    type="number"
                                                                    step="any"
                                                                    min="0"
                                                                    autoFocus
                                                                    aria-label={`Set stock quantity for ${item.name}`}
                                                                    value={inlineQtyDraft}
                                                                    onChange={(e) =>
                                                                        setInlineQtyDraft(
                                                                            e.target.value
                                                                        )
                                                                    }
                                                                    onKeyDown={(e) => {
                                                                        if (
                                                                            e.key ===
                                                                            "Enter"
                                                                        ) {
                                                                            e.preventDefault();
                                                                            void commitInlineStockEdit(
                                                                                item
                                                                            );
                                                                        } else if (
                                                                            e.key ===
                                                                            "Escape"
                                                                        ) {
                                                                            setInlineEditId(
                                                                                null
                                                                            );
                                                                        }
                                                                    }}
                                                                    className="h-7 w-20 text-right font-mono text-xs bg-white"
                                                                />
                                                                <button
                                                                    type="button"
                                                                    onClick={() =>
                                                                        void commitInlineStockEdit(
                                                                            item
                                                                        )
                                                                    }
                                                                    aria-label={`Save stock for ${item.name}`}
                                                                    className="h-7 w-7 inline-flex items-center justify-center rounded border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                                                                >
                                                                    <Check className="w-3.5 h-3.5" />
                                                                </button>
                                                            </div>
                                                        ) : (
                                                            <button
                                                                type="button"
                                                                title="Click to set exact stock"
                                                                onClick={() => {
                                                                    setInlineEditId(
                                                                        item.id
                                                                    );
                                                                    setInlineQtyDraft(
                                                                        String(
                                                                            item.stock_qty
                                                                        )
                                                                    );
                                                                }}
                                                                className={cn(
                                                                    "inline-flex items-center gap-1 font-mono text-sm font-semibold tabular-nums hover:underline",
                                                                    item.stock_qty <=
                                                                        0
                                                                        ? "text-red-600"
                                                                        : isLow
                                                                          ? "text-amber-700"
                                                                          : "text-emerald-700"
                                                                )}
                                                            >
                                                                {item.stock_qty}{" "}
                                                                {item.unit}
                                                            </button>
                                                        )}
                                                    </TableCell>
                                                    <TableCell className="text-right font-mono text-xs text-slate-500 tabular-nums">
                                                        {cover === null
                                                            ? "Idle"
                                                            : `${cover}d`}
                                                    </TableCell>
                                                    <TableCell>
                                                        <Select
                                                            value={
                                                                item.stock_policy ||
                                                                "auto"
                                                            }
                                                            disabled={isBusy}
                                                            onValueChange={(
                                                                val
                                                            ) =>
                                                                handleAdjustStock(
                                                                    item,
                                                                    {
                                                                        stock_policy:
                                                                            val as StockPolicy,
                                                                    }
                                                                )
                                                            }
                                                        >
                                                            <SelectTrigger className="h-8 w-36 text-xs bg-white">
                                                                <SelectValue />
                                                            </SelectTrigger>
                                                            <SelectContent>
                                                                <SelectItem value="auto">
                                                                    Auto
                                                                </SelectItem>
                                                                <SelectItem value="keep_more">
                                                                    Keep More
                                                                </SelectItem>
                                                                <SelectItem value="keep_steady">
                                                                    Keep Steady
                                                                </SelectItem>
                                                                <SelectItem value="reduce_stock">
                                                                    Reduce Stock
                                                                </SelectItem>
                                                                <SelectItem value="discontinue">
                                                                    Discontinue
                                                                </SelectItem>
                                                            </SelectContent>
                                                        </Select>
                                                    </TableCell>
                                                    <TableCell className="text-right">
                                                        <div className="inline-flex items-center gap-1">
                                                            <Button
                                                                variant="outline"
                                                                size="sm"
                                                                disabled={
                                                                    isBusy ||
                                                                    item.stock_qty <=
                                                                        0
                                                                }
                                                                onClick={() =>
                                                                    handleAdjustStock(
                                                                        item,
                                                                        {
                                                                            delta: -1,
                                                                        }
                                                                    )
                                                                }
                                                                className="h-7 px-2 text-xs font-mono"
                                                            >
                                                                {isBusy ? (
                                                                    <Loader2 className="w-3 h-3 animate-spin" />
                                                                ) : (
                                                                    "-1"
                                                                )}
                                                            </Button>
                                                            <Button
                                                                variant="outline"
                                                                size="sm"
                                                                disabled={
                                                                    isBusy
                                                                }
                                                                onClick={() =>
                                                                    handleAdjustStock(
                                                                        item,
                                                                        {
                                                                            delta: 1,
                                                                        }
                                                                    )
                                                                }
                                                                className="h-7 px-2 text-xs font-mono"
                                                            >
                                                                +1
                                                            </Button>
                                                            <Button
                                                                variant="outline"
                                                                size="sm"
                                                                disabled={
                                                                    isBusy
                                                                }
                                                                onClick={() =>
                                                                    handleAdjustStock(
                                                                        item,
                                                                        {
                                                                            delta: 10,
                                                                        }
                                                                    )
                                                                }
                                                                className="h-7 px-2 text-xs font-mono"
                                                            >
                                                                +10
                                                            </Button>
                                                            <Button
                                                                variant="ghost"
                                                                size="sm"
                                                                onClick={() =>
                                                                    navigate(
                                                                        `/campaigns?product=${encodeURIComponent(
                                                                            item.name
                                                                        )}&price=${encodeURIComponent(
                                                                            `${currency} ${item.price}`
                                                                        )}`
                                                                    )
                                                                }
                                                                className="h-7 px-2 text-xs text-emerald-700 hover:text-emerald-900 gap-1"
                                                            >
                                                                <Megaphone className="w-3 h-3" />
                                                                Promote
                                                            </Button>
                                                            <Button
                                                                variant="ghost"
                                                                size="icon"
                                                                aria-label={`Edit ${item.name}`}
                                                                onClick={() =>
                                                                    openEditModal(
                                                                        item
                                                                    )
                                                                }
                                                                className="h-7 w-7 text-slate-500 hover:text-slate-900"
                                                            >
                                                                <Pencil className="w-3.5 h-3.5" />
                                                            </Button>
                                                            <Button
                                                                variant="ghost"
                                                                size="icon"
                                                                aria-label={`Delete ${item.name}`}
                                                                onClick={() =>
                                                                    setItemToDelete(
                                                                        item
                                                                    )
                                                                }
                                                                className="h-7 w-7 text-slate-400 hover:text-rose-600"
                                                            >
                                                                <Trash2 className="w-3.5 h-3.5" />
                                                            </Button>
                                                        </div>
                                                    </TableCell>
                                                </TableRow>
                                            );
                                        })}
                                    </TableBody>
                                </Table>
                            </div>
                            </>
                        )}
                    </div>
                        </>
                    )}
                </div>
            </main>

            {modalOpen && guidedAddMode && !editingItemId && (
                <div
                    aria-hidden="true"
                    className="fixed inset-0 z-40 bg-black/45 backdrop-blur-[1px]"
                />
            )}
            <Dialog
                modal={!guidedAddMode}
                open={modalOpen}
                onOpenChange={(open) => {
                    setModalOpen(open);
                    if (!open) {
                        setEditingItemId(null);
                        if (guidedAddMode) {
                            setGuidedAddMode(false);
                            setGuidedMissing([]);
                            window.dispatchEvent(
                                new CustomEvent("merchanthq:add-item-closed", {
                                    detail: { saved: false },
                                })
                            );
                        }
                    }
                }}
            >
                <DialogContent
                    className="sm:max-w-md max-h-[72dvh] -translate-y-[58%] overflow-y-auto"
                    onPointerDownOutside={(e) => {
                        const target = e.target as HTMLElement | null;
                        if (target?.closest?.("[data-voice-draft-dock], [data-testid='live-talk-dock']")) {
                            e.preventDefault();
                        }
                    }}
                    onInteractOutside={(e) => {
                        const target = e.target as HTMLElement | null;
                        if (target?.closest?.("[data-voice-draft-dock], [data-testid='live-talk-dock']")) {
                            e.preventDefault();
                        }
                    }}
                >
                    <DialogHeader>
                        <DialogTitle>
                            {editingItemId ? "Edit Item" : "Add Item"}
                        </DialogTitle>
                    </DialogHeader>
                    {guidedAddMode && !editingItemId && (
                        <div className="rounded-xl border border-primary/25 bg-primary/5 px-3 py-2 flex items-center gap-2 text-xs text-foreground">
                            <Sparkles className="w-3.5 h-3.5 text-primary shrink-0" />
                            <span className="leading-snug">
                                {guidedMissing.length > 0
                                    ? `AI filled what you shared — please add ${guidedMissing
                                          .map((f) => (f === "stock_qty" ? "stock qty" : f))
                                          .join(", ")} by voice or typing.`
                                    : "Everything looks filled! Review below, then say \"save it\" or tap Save Product."}
                            </span>
                        </div>
                    )}
                    <form
                        onSubmit={handleSaveProduct}
                        className="space-y-4 mt-2"
                    >
                        {/* Camera Photo + Cloudflare Workers AI Studio Enhancement */}
                        <div className="flex items-center gap-3 p-3 rounded-xl border border-border bg-secondary/40">
                            <div className="w-16 h-16 rounded-lg border border-border bg-card overflow-hidden flex items-center justify-center shrink-0">
                                {skuImageUrl ? (
                                    <img
                                        src={skuImageUrl}
                                        alt={skuName || "Product preview"}
                                        className="w-full h-full object-cover"
                                    />
                                ) : (
                                    <Camera className="w-5 h-5 text-muted-foreground" />
                                )}
                            </div>
                            <div className="flex-1 min-w-0 space-y-2">
                                <p className="text-xs font-medium text-foreground">
                                    Product Photo (for WhatsApp replies)
                                </p>
                                <div className="flex flex-wrap items-center gap-2">
                                    <label className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-border bg-card text-xs font-medium text-foreground hover:bg-secondary cursor-pointer whitespace-nowrap">
                                        <Camera className="w-3.5 h-3.5 text-primary" />
                                        Take Photo
                                        <input
                                            type="file"
                                            accept="image/*"
                                            capture="environment"
                                            onChange={handleProductPhotoPick}
                                            className="sr-only"
                                        />
                                    </label>
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        disabled={enhancingPhoto}
                                        onClick={handleEnhanceProductPhoto}
                                        className="h-8 px-2.5 text-xs gap-1.5 bg-card border-primary/30 text-primary hover:bg-primary/5 whitespace-nowrap"
                                    >
                                        {enhancingPhoto ? (
                                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                        ) : (
                                            <Sparkles className="w-3.5 h-3.5" />
                                        )}
                                        {enhancingPhoto ? "Enhancing..." : "Enhance with AI"}
                                    </Button>
                                </div>
                            </div>
                        </div>

                        <div className="space-y-1.5">
                            <Label htmlFor="inv-name">Product Name</Label>
                            <Input
                                id="inv-name"
                                value={skuName}
                                onChange={(e) => setSkuName(e.target.value)}
                                placeholder="e.g., Basmati Rice or Tomato"
                                className={cn(
                                    guidedAddMode &&
                                        guidedMissing.includes("name") &&
                                        !skuName.trim() &&
                                        "ring-2 ring-amber-400/70 border-amber-400"
                                )}
                                required
                            />
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                            <div className="space-y-1.5">
                                <Label htmlFor="inv-price">Price ({currency})</Label>
                                <Input
                                    id="inv-price"
                                    type="number"
                                    min="1"
                                    value={skuPrice}
                                    onChange={(e) =>
                                        setSkuPrice(e.target.value)
                                    }
                                    placeholder="140"
                                    className={cn(
                                        guidedAddMode &&
                                            guidedMissing.includes("price") &&
                                            !skuPrice.trim() &&
                                            "ring-2 ring-amber-400/70 border-amber-400"
                                    )}
                                    required
                                />
                            </div>
                            <div className="space-y-1.5">
                                <Label htmlFor="inv-unit">Unit</Label>
                                <Input
                                    id="inv-unit"
                                    value={skuUnit}
                                    onChange={(e) => setSkuUnit(e.target.value)}
                                    placeholder="pcs / kg / box / session"
                                    className={cn(
                                        guidedAddMode &&
                                            guidedMissing.includes("unit") &&
                                            !skuUnit.trim() &&
                                            "ring-2 ring-amber-400/70 border-amber-400"
                                    )}
                                    required
                                />
                            </div>
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                            <div className="space-y-1.5">
                                <Label htmlFor="inv-stock">Stock Qty</Label>
                                <Input
                                    id="inv-stock"
                                    type="number"
                                    step="any"
                                    min="0"
                                    value={skuStock}
                                    onChange={(e) =>
                                        setSkuStock(e.target.value)
                                    }
                                    placeholder="20"
                                    className={cn(
                                        guidedAddMode &&
                                            guidedMissing.includes("stock_qty") &&
                                            !skuStock.trim() &&
                                            "ring-2 ring-amber-400/70 border-amber-400"
                                    )}
                                    required
                                />
                            </div>
                            <div className="space-y-1.5">
                                <Label htmlFor="inv-threshold">
                                    Low Stock Alert
                                </Label>
                                <Input
                                    id="inv-threshold"
                                    type="number"
                                    step="any"
                                    min="0"
                                    value={skuThreshold}
                                    onChange={(e) =>
                                        setSkuThreshold(e.target.value)
                                    }
                                    placeholder="6"
                                />
                            </div>
                        </div>
                        <div className="space-y-2 pt-1">
                            <Label>Selling Mode</Label>
                            <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-lg">
                                <button
                                    type="button"
                                    onClick={() => setSkuSellMode("loose")}
                                    className={cn(
                                        "py-1.5 text-xs font-medium rounded-md transition-colors",
                                        skuSellMode === "loose"
                                            ? "bg-white text-slate-900 shadow-sm"
                                            : "text-slate-600 hover:text-slate-900"
                                    )}
                                >
                                    Loose / Weighable
                                </button>
                                <button
                                    type="button"
                                    onClick={() =>
                                        setSkuSellMode("fixed_packs")
                                    }
                                    className={cn(
                                        "py-1.5 text-xs font-medium rounded-md transition-colors",
                                        skuSellMode === "fixed_packs"
                                            ? "bg-white text-slate-900 shadow-sm"
                                            : "text-slate-600 hover:text-slate-900"
                                    )}
                                >
                                    Fixed Packets
                                </button>
                            </div>
                        </div>
                        {skuSellMode === "fixed_packs" && (
                            <div className="space-y-1.5">
                                <Label htmlFor="inv-pack-sizes">
                                    Available Pack Sizes (comma-separated)
                                </Label>
                                <Input
                                    id="inv-pack-sizes"
                                    value={skuPackSizes}
                                    onChange={(e) =>
                                        setSkuPackSizes(e.target.value)
                                    }
                                    placeholder="e.g., 500ml, 1L"
                                />
                                <div className="flex flex-wrap gap-1.5 pt-0.5">
                                    {[
                                        "500ml, 1L",
                                        "250g, 500g, 1kg",
                                        "1 pack",
                                    ].map((preset) => (
                                        <button
                                            key={preset}
                                            type="button"
                                            onClick={() =>
                                                setSkuPackSizes(preset)
                                            }
                                            className="px-2 py-0.5 rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] text-slate-600"
                                        >
                                            {preset}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        )}
                        <DialogFooter className="pt-2">
                            <Button
                                type="button"
                                variant="outline"
                                onClick={() => setModalOpen(false)}
                            >
                                Cancel
                            </Button>
                            <Button type="submit" disabled={savingSku}>
                                {savingSku && (
                                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                                )}
                                Save Product
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>

            <Dialog
                open={Boolean(itemToDelete)}
                onOpenChange={(open) => {
                    if (!open && !deletingSku) setItemToDelete(null);
                }}
            >
                <DialogContent className="sm:max-w-sm">
                    <DialogHeader>
                        <DialogTitle>
                            Delete {itemToDelete?.name}?
                        </DialogTitle>
                        <DialogDescription>
                            This permanently removes this SKU from your live
                            catalog and WhatsApp AI stock checks.
                        </DialogDescription>
                    </DialogHeader>
                    <DialogFooter className="gap-2 sm:gap-0">
                        <Button
                            type="button"
                            variant="outline"
                            onClick={() => setItemToDelete(null)}
                            disabled={deletingSku}
                        >
                            Cancel
                        </Button>
                        <Button
                            type="button"
                            variant="destructive"
                            onClick={confirmDeleteItem}
                            disabled={deletingSku}
                        >
                            {deletingSku && (
                                <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
                            )}
                            {deletingSku ? "Deleting..." : "Delete SKU"}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    );
}
