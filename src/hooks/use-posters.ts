import { useState, useEffect, useCallback } from "react";
import { api } from "@/lib/api";

import type { SocialPostJob } from "@/lib/api";

export interface PosterPublishSummary {
    jobs: SocialPostJob[];
    published_count: number;
    failed_count: number;
    whatsapp_sent_count: number;
    whatsapp_failed_count: number;
}

export interface PosterGeneration {
    id: string;
    tenant_id: string;
    image_url: string;
    image_caption: string | null;
    created_at: string;
    storefront_url?: string | null;
    publish_summary?: PosterPublishSummary | null;
}

export interface PosterListResponse {
    items: PosterGeneration[];
    total: number;
    page: number;
    page_size: number;
    total_pages: number;
}

export interface GeneratePosterPayload {
    productName: string;
    price?: string;
    offer?: string;
    channel?: string;
    image?: { data: string; mimeType: string } | null;
    auto_publish_account_ids?: string[];
    auto_publish_whatsapp_phones?: string[];
    include_whatsapp_cta?: boolean;
}

export const posterApi = {
    getPosters: async (
        page: number = 1,
        pageSize: number = 20
    ): Promise<PosterListResponse> => {
        const response = await api.get<PosterListResponse>(`/api/v1/posters`, {
            params: { page, page_size: pageSize },
        });
        return response.data;
    },

    getPoster: async (posterId: string): Promise<PosterGeneration> => {
        const response = await api.get<PosterGeneration>(
            `/api/v1/posters/${posterId}`
        );
        return response.data;
    },

    generatePoster: async (
        payload: GeneratePosterPayload
    ): Promise<PosterGeneration> => {
        const response = await api.post<PosterGeneration>(
            `/api/v1/posters/generate`,
            payload
        );
        return response.data;
    },

    deletePoster: async (posterId: string): Promise<void> => {
        await api.delete(`/api/v1/posters/${posterId}`);
    },
};

export function usePosters(page: number = 1, pageSize: number = 20) {
    const [posters, setPosters] = useState<PosterGeneration[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [totalPages, setTotalPages] = useState(0);
    const [total, setTotal] = useState(0);

    const fetchPosters = useCallback(async () => {
        try {
            setLoading(true);
            setError(null);
            const data = await posterApi.getPosters(page, pageSize);
            setPosters(data.items);
            setTotalPages(data.total_pages);
            setTotal(data.total);
        } catch (err) {
            const errorMessage =
                err instanceof Error ? err.message : "Failed to load posters";
            setError(errorMessage);
            console.error("Error fetching posters:", err);
        } finally {
            setLoading(false);
        }
    }, [page, pageSize]);

    useEffect(() => {
        fetchPosters();
    }, [fetchPosters]);

    return {
        posters,
        loading,
        error,
        totalPages,
        total,
        refresh: fetchPosters,
        setPosters,
        setTotal,
    };
}
