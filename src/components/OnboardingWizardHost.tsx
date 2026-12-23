import { useCallback, useEffect, useState } from "react";
import BusinessSetupModal from "@/components/BusinessSetupModal";
import {
    businessProfileApi,
    type BusinessCategoryMeta,
    type BusinessProfile,
    type CurrencyOption,
} from "@/lib/api";

export default function OnboardingWizardHost() {
    const [open, setOpen] = useState(false);
    const [profile, setProfile] = useState<BusinessProfile | null>(null);
    const [categories, setCategories] = useState<BusinessCategoryMeta[]>([]);
    const [currencies, setCurrencies] = useState<CurrencyOption[]>([]);

    const loadProfile = useCallback(async (forceOpen = false) => {
        try {
            const data = await businessProfileApi.get();
            setProfile(data.profile);
            setCategories(data.categories);
            setCurrencies(data.currencies);
            if (forceOpen || data.profile.onboarding_status === "pending") {
                setOpen(true);
            }
        } catch {
            // Silent ignore if unauthenticated or offline
        }
    }, []);

    useEffect(() => {
        loadProfile(false);
    }, [loadProfile]);

    useEffect(() => {
        const handleOpenRequest = () => {
            loadProfile(true);
        };
        window.addEventListener("merchanthq:open-business-setup", handleOpenRequest);
        return () => {
            window.removeEventListener(
                "merchanthq:open-business-setup",
                handleOpenRequest
            );
        };
    }, [loadProfile]);

    if (!profile) return null;

    return (
        <BusinessSetupModal
            open={open}
            onOpenChange={setOpen}
            initialProfile={profile}
            categories={categories}
            currencies={currencies}
            onProfileUpdated={setProfile}
        />
    );
}
