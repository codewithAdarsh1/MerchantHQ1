import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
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
    whatsappOrdersApi,
    type ComboBundleRecord,
    type InventoryItem,
} from "@/lib/api";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { formatMoney } from "@/lib/currency";
import { Layers, Loader2, Pencil, Plus, Trash2, X } from "lucide-react";

interface CombosSectionProps {
    combos: ComboBundleRecord[];
    inventory: InventoryItem[];
    currency?: string;
    onCombosChange: (combos: ComboBundleRecord[]) => void;
    createModalOpen?: boolean;
    onCreateModalOpenChange?: (open: boolean) => void;
}

interface DraftComponent {
    item_id: string;
    qty: string;
}

export default function CombosSection({
    combos,
    inventory,
    currency = "NPR",
    onCombosChange,
    createModalOpen = false,
    onCreateModalOpenChange,
}: CombosSectionProps) {
    const { toast } = useToast();

    const [dialogOpen, setDialogOpen] = useState(false);
    const [editingComboId, setEditingComboId] = useState<string | null>(null);
    const [name, setName] = useState("");
    const [description, setDescription] = useState("");
    const [comboPrice, setComboPrice] = useState("");
    const [components, setComponents] = useState<DraftComponent[]>([]);
    const [saving, setSaving] = useState(false);
    const [busyId, setBusyId] = useState<string | null>(null);
    const [comboToDelete, setComboToDelete] =
        useState<ComboBundleRecord | null>(null);
    const [deleting, setDeleting] = useState(false);

    const inventoryMap = useMemo(
        () => new Map(inventory.map((item) => [item.id, item])),
        [inventory]
    );

    const openCreateDialog = () => {
        setEditingComboId(null);
        setName("");
        setDescription("");
        setComboPrice("");
        const firstTwo = inventory.slice(0, 2).map((item) => ({
            item_id: item.id,
            qty: "1",
        }));
        setComponents(firstTwo);
        setDialogOpen(true);
    };

    useEffect(() => {
        if (createModalOpen) {
            openCreateDialog();
            onCreateModalOpenChange?.(false);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [createModalOpen]);

    const openEditDialog = (combo: ComboBundleRecord) => {
        setEditingComboId(combo.id);
        setName(combo.name);
        setDescription(combo.description || "");
        setComboPrice(String(combo.combo_price));
        setComponents(
            combo.components.map((c) => ({
                item_id: c.item_id,
                qty: String(c.qty),
            }))
        );
        setDialogOpen(true);
    };

    const regularSum = useMemo(() => {
        return components.reduce((sum, row) => {
            const item = inventoryMap.get(row.item_id);
            const qty = Math.max(0, Number(row.qty) || 0);
            return item ? sum + item.price * qty : sum;
        }, 0);
    }, [components, inventoryMap]);

    const handleAddComponentRow = () => {
        const unused = inventory.find(
            (i) => !components.some((c) => c.item_id === i.id)
        );
        const fallback = unused || inventory[0];
        if (!fallback) return;
        setComponents((prev) => [
            ...prev,
            { item_id: fallback.id, qty: "1" },
        ]);
    };

    const handleSaveCombo = async (e: React.FormEvent) => {
        e.preventDefault();
        const cleanedComponents = components
            .filter((c) => c.item_id && Number(c.qty) > 0)
            .map((c) => ({
                item_id: c.item_id,
                qty: Math.max(0.1, Number(c.qty) || 1),
            }));
        // Deduplicate by item_id while keeping order
        const uniqueMap = new Map<string, number>();
        for (const c of cleanedComponents) {
            uniqueMap.set(c.item_id, (uniqueMap.get(c.item_id) || 0) + c.qty);
        }
        const uniqueComponents = Array.from(uniqueMap.entries()).map(
            ([item_id, qty]) => ({ item_id, qty })
        );

        if (!name.trim() || uniqueComponents.length < 2) {
            toast({
                title: "Add at least 2 products",
                description:
                    "Enter a combo name and pick at least 2 distinct inventory SKUs.",
                variant: "destructive",
            });
            return;
        }

        const priceNum = comboPrice.trim() ? Number(comboPrice) : undefined;
        if (
            priceNum !== undefined &&
            (!Number.isFinite(priceNum) || priceNum <= 0)
        ) {
            toast({
                title: "Invalid bundle price",
                description: `Enter a positive ${currency} amount or leave blank for auto sum.`,
                variant: "destructive",
            });
            return;
        }

        setSaving(true);
        try {
            const res = await whatsappOrdersApi.createCombo({
                id: editingComboId ?? undefined,
                name: name.trim(),
                description: description.trim() || undefined,
                components: uniqueComponents,
                combo_price: priceNum,
            });
            onCombosChange(res.combos);
            setDialogOpen(false);
            window.dispatchEvent(new CustomEvent("merchanthq:workspace-updated"));
            toast({
                title: editingComboId ? "Combo updated" : "Combo created",
                description: `${res.combo.name} · ${formatMoney(res.combo.combo_price, currency)}`,
            });
        } catch {
            toast({
                title: "Could not save combo",
                description: "Verify all selected items exist in stock.",
                variant: "destructive",
            });
        } finally {
            setSaving(false);
        }
    };

    const handleToggleCombo = async (combo: ComboBundleRecord) => {
        setBusyId(combo.id);
        try {
            const res = await whatsappOrdersApi.toggleCombo(
                combo.id,
                !combo.active
            );
            onCombosChange(res.combos);
            window.dispatchEvent(new CustomEvent("merchanthq:workspace-updated"));
            toast({
                title: res.combo.active ? "Combo activated" : "Combo paused",
                description: `${res.combo.name} is now ${res.combo.active ? "available on WhatsApp" : "hidden from WhatsApp suggestions"}.`,
            });
        } catch {
            toast({
                title: "Could not update combo",
                variant: "destructive",
            });
        } finally {
            setBusyId(null);
        }
    };

    const handleDeleteCombo = async () => {
        if (!comboToDelete) return;
        setDeleting(true);
        try {
            const res = await whatsappOrdersApi.deleteCombo(comboToDelete.id);
            onCombosChange(res.combos);
            setComboToDelete(null);
            window.dispatchEvent(new CustomEvent("merchanthq:workspace-updated"));
            toast({
                title: "Combo deleted",
                description: `${comboToDelete.name} removed. Individual items stay live.`,
            });
        } catch {
            toast({
                title: "Could not delete combo",
                variant: "destructive",
            });
        } finally {
            setDeleting(false);
        }
    };

    const activeCount = combos.filter((c) => c.active).length;

    return (
        <div className="space-y-5">
            {/* Principle Banner */}
            <div className="rounded-xl bg-white border border-slate-200/80 px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                        <h2 className="text-sm font-semibold text-slate-900">
                            Optional Combos &amp; Bundles
                        </h2>
                        <span className="text-xs font-medium text-emerald-700 tabular-nums">
                            · {activeCount} active
                        </span>
                    </div>
                    <p className="text-xs text-slate-500">
                        All component SKUs remain 100% independently sellable when a customer asks for a single item on WhatsApp.
                    </p>
                </div>
                <Button
                    size="sm"
                    onClick={openCreateDialog}
                    disabled={inventory.length < 2}
                    className="whitespace-nowrap shrink-0 gap-1.5 self-start sm:self-auto"
                >
                    <Plus className="w-4 h-4" />
                    New Combo
                </Button>
            </div>

            {combos.length === 0 ? (
                <div className="rounded-xl bg-white border border-slate-200/80 p-12 text-center space-y-3">
                    <Layers className="w-10 h-10 text-slate-300 mx-auto" />
                    <p className="text-sm font-semibold text-slate-800">
                        No combos configured yet
                    </p>
                    <p className="text-xs text-slate-500 max-w-md mx-auto">
                        Group popular SKUs into an optional value bundle (for example, a tea &amp; snack pack) without locking individual sales.
                    </p>
                    <Button
                        size="sm"
                        onClick={openCreateDialog}
                        disabled={inventory.length < 2}
                        className="gap-1.5"
                    >
                        <Plus className="w-4 h-4" />
                        Create First Combo
                    </Button>
                </div>
            ) : (
                <div className="grid gap-4 md:grid-cols-2">
                    {combos.map((combo) => {
                        const regularTotal = combo.components.reduce((sum, comp) => {
                            const inv = inventoryMap.get(comp.item_id);
                            return inv ? sum + inv.price * comp.qty : sum;
                        }, 0);
                        const savings = Math.max(
                            0,
                            Math.round(regularTotal - combo.combo_price)
                        );
                        const isBusy = busyId === combo.id;

                        return (
                            <div
                                key={combo.id}
                                className="rounded-xl bg-white border border-slate-200/80 p-5 flex flex-col justify-between gap-4"
                            >
                                <div className="space-y-3">
                                    <div className="flex items-start justify-between gap-3">
                                        <div className="min-w-0">
                                            <div className="flex items-center gap-2">
                                                <h3 className="font-semibold text-slate-900 truncate">
                                                    {combo.name}
                                                </h3>
                                                <span
                                                    className={cn(
                                                        "text-xs font-medium shrink-0",
                                                        combo.active
                                                            ? "text-emerald-700"
                                                            : "text-slate-400"
                                                    )}
                                                >
                                                    {combo.active
                                                        ? "Active"
                                                        : "Paused"}
                                                </span>
                                            </div>
                                            {combo.description && (
                                                <p className="text-xs text-slate-500 mt-1 line-clamp-2">
                                                    {combo.description}
                                                </p>
                                            )}
                                        </div>

                                        <Switch
                                            aria-label={`Toggle ${combo.name}`}
                                            checked={combo.active}
                                            disabled={isBusy}
                                            onCheckedChange={() =>
                                                handleToggleCombo(combo)
                                            }
                                        />
                                    </div>

                                    <div className="border-t border-slate-100 pt-3 space-y-1.5">
                                        {combo.components.map((comp) => {
                                            const inv = inventoryMap.get(
                                                comp.item_id
                                            );
                                            const outOfStock =
                                                inv && inv.stock_qty < comp.qty;
                                            return (
                                                <div
                                                    key={`${combo.id}-${comp.item_id}`}
                                                    className="flex items-center justify-between text-xs"
                                                >
                                                    <span className="text-slate-700">
                                                        {comp.qty} {comp.unit} ·{" "}
                                                        {comp.name}
                                                    </span>
                                                    <span
                                                        className={cn(
                                                            "font-mono tabular-nums",
                                                            outOfStock
                                                                ? "text-amber-700"
                                                                : "text-slate-400"
                                                        )}
                                                    >
                                                        {inv
                                                            ? formatMoney(
                                                                  Math.round(
                                                                      inv.price *
                                                                          comp.qty
                                                                  ),
                                                                  currency
                                                              )
                                                            : "Removed SKU"}
                                                    </span>
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>

                                <div className="border-t border-slate-100 pt-3 flex items-center justify-between gap-3">
                                    <div className="flex items-baseline gap-2 min-w-0">
                                        <span className="text-base font-bold text-slate-900 font-mono tabular-nums">
                                            {formatMoney(
                                                combo.combo_price,
                                                currency
                                            )}
                                        </span>
                                        {regularTotal > 0 && (
                                            <span className="text-xs text-slate-400 line-through font-mono tabular-nums">
                                                {formatMoney(
                                                    Math.round(regularTotal),
                                                    currency
                                                )}
                                            </span>
                                        )}
                                        {savings > 0 && (
                                            <span className="text-xs font-medium text-emerald-700 tabular-nums">
                                                Save{" "}
                                                {formatMoney(savings, currency)}
                                            </span>
                                        )}
                                    </div>

                                    <div className="flex items-center gap-1 shrink-0">
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            size="sm"
                                            onClick={() => openEditDialog(combo)}
                                            className="h-8 px-2.5 text-xs text-slate-600 hover:text-slate-900 gap-1"
                                        >
                                            <Pencil className="w-3.5 h-3.5" />
                                            Edit
                                        </Button>
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            size="icon"
                                            aria-label={`Delete ${combo.name}`}
                                            onClick={() =>
                                                setComboToDelete(combo)
                                            }
                                            className="h-8 w-8 text-slate-400 hover:text-rose-600"
                                        >
                                            <Trash2 className="w-3.5 h-3.5" />
                                        </Button>
                                    </div>
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}

            {/* Create / Edit Combo Dialog */}
            <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
                <DialogContent className="sm:max-w-lg">
                    <DialogHeader>
                        <DialogTitle>
                            {editingComboId
                                ? "Edit Product Combo"
                                : "Create Product Combo"}
                        </DialogTitle>
                        <DialogDescription>
                            Combine 2 or more catalog items into a bundle price. Every SKU still sells separately whenever requested individually.
                        </DialogDescription>
                    </DialogHeader>

                    <form onSubmit={handleSaveCombo} className="space-y-4 mt-1">
                        <div className="space-y-1.5">
                            <Label htmlFor="combo-name">Combo Name</Label>
                            <Input
                                id="combo-name"
                                value={name}
                                onChange={(e) => setName(e.target.value)}
                                placeholder="e.g., Tea & Biscuit Saver Pack"
                                required
                            />
                        </div>

                        <div className="space-y-1.5">
                            <Label htmlFor="combo-desc">
                                Short Description (optional)
                            </Label>
                            <Input
                                id="combo-desc"
                                value={description}
                                onChange={(e) => setDescription(e.target.value)}
                                placeholder="e.g., Great pairing for morning tea"
                            />
                        </div>

                        <div className="space-y-2">
                            <div className="flex items-center justify-between">
                                <Label>Included Products</Label>
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    onClick={handleAddComponentRow}
                                    className="h-7 px-2 text-xs text-emerald-700 hover:text-emerald-900"
                                >
                                    <Plus className="w-3.5 h-3.5 mr-1" />
                                    Add Item
                                </Button>
                            </div>
                            <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                                {components.map((row, index) => (
                                    <div
                                        key={`comp-row-${index}`}
                                        className="flex items-center gap-2"
                                    >
                                        <div className="flex-1 min-w-0">
                                            <Select
                                                value={row.item_id}
                                                onValueChange={(val) =>
                                                    setComponents((prev) =>
                                                        prev.map((r, i) =>
                                                            i === index
                                                                ? {
                                                                      ...r,
                                                                      item_id:
                                                                          val,
                                                                  }
                                                                : r
                                                        )
                                                    )
                                                }
                                            >
                                                <SelectTrigger className="h-9">
                                                    <SelectValue placeholder="Choose product" />
                                                </SelectTrigger>
                                                <SelectContent>
                                                    {inventory.map((item) => (
                                                        <SelectItem
                                                            key={item.id}
                                                            value={item.id}
                                                        >
                                                            {item.name} (
                                                            {formatMoney(
                                                                item.price,
                                                                currency
                                                            )}
                                                            /{item.unit})
                                                        </SelectItem>
                                                    ))}
                                                </SelectContent>
                                            </Select>
                                        </div>
                                        <Input
                                            type="number"
                                            step="any"
                                            min="0.1"
                                            aria-label="Component quantity"
                                            value={row.qty}
                                            onChange={(e) =>
                                                setComponents((prev) =>
                                                    prev.map((r, i) =>
                                                        i === index
                                                            ? {
                                                                  ...r,
                                                                  qty: e.target
                                                                      .value,
                                                              }
                                                            : r
                                                    )
                                                )
                                            }
                                            className="w-20 h-9 font-mono"
                                        />
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            size="icon"
                                            aria-label="Remove item"
                                            disabled={components.length <= 2}
                                            onClick={() =>
                                                setComponents((prev) =>
                                                    prev.filter(
                                                        (_, i) => i !== index
                                                    )
                                                )
                                            }
                                            className="h-9 w-8 text-slate-400 hover:text-rose-600 shrink-0"
                                        >
                                            <X className="w-4 h-4" />
                                        </Button>
                                    </div>
                                ))}
                            </div>
                        </div>

                        <div className="grid sm:grid-cols-2 gap-3 pt-1">
                            <div className="space-y-1.5">
                                <Label htmlFor="combo-price">
                                    Combo Price ({currency})
                                </Label>
                                <Input
                                    id="combo-price"
                                    type="number"
                                    min="1"
                                    value={comboPrice}
                                    onChange={(e) =>
                                        setComboPrice(e.target.value)
                                    }
                                    placeholder={
                                        regularSum > 0
                                            ? `${Math.max(1, Math.round(regularSum * 0.9))}`
                                            : `Bundle ${currency}`
                                    }
                                />
                            </div>
                            <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-3.5 py-2 flex flex-col justify-center">
                                <span className="text-[11px] font-medium text-slate-500">
                                    Regular Sum vs Bundle
                                </span>
                                <span className="text-sm font-semibold text-slate-900 font-mono tabular-nums mt-0.5">
                                    {formatMoney(
                                        Math.round(regularSum),
                                        currency
                                    )}
                                    {comboPrice && Number(comboPrice) > 0 && regularSum > Number(comboPrice) && (
                                        <span className="text-emerald-700 font-sans text-xs font-medium ml-2">
                                            (Save{" "}
                                            {formatMoney(
                                                Math.round(
                                                    regularSum - Number(comboPrice)
                                                ),
                                                currency
                                            )}
                                            )
                                        </span>
                                    )}
                                </span>
                            </div>
                        </div>

                        <DialogFooter className="pt-2">
                            <Button
                                type="button"
                                variant="outline"
                                onClick={() => setDialogOpen(false)}
                            >
                                Cancel
                            </Button>
                            <Button type="submit" disabled={saving}>
                                {saving && (
                                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                                )}
                                {editingComboId ? "Save Combo" : "Create Combo"}
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>

            {/* Delete Confirmation */}
            <Dialog
                open={Boolean(comboToDelete)}
                onOpenChange={(open) => {
                    if (!open && !deleting) setComboToDelete(null);
                }}
            >
                <DialogContent className="sm:max-w-sm">
                    <DialogHeader>
                        <DialogTitle>
                            Delete {comboToDelete?.name}?
                        </DialogTitle>
                        <DialogDescription>
                            This removes the bundle option only. All component SKUs stay active in your catalog.
                        </DialogDescription>
                    </DialogHeader>
                    <DialogFooter className="gap-2 sm:gap-0">
                        <Button
                            type="button"
                            variant="outline"
                            onClick={() => setComboToDelete(null)}
                            disabled={deleting}
                        >
                            Cancel
                        </Button>
                        <Button
                            type="button"
                            variant="destructive"
                            onClick={handleDeleteCombo}
                            disabled={deleting}
                        >
                            {deleting ? "Deleting..." : "Delete Combo"}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    );
}
