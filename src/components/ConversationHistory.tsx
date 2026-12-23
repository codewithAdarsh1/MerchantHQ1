import { useState, useEffect } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import {
    History,
    Loader2,
    ChevronDown,
    ChevronRight,
    Plus,
    MessageSquare,
} from "lucide-react";
import { chatApi, type ConversationListItem } from "@/lib/api";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";

interface ConversationHistoryProps {
    collapsed?: boolean;
}

export default function ConversationHistory({
    collapsed = false,
}: ConversationHistoryProps) {
    const navigate = useNavigate();
    const { conversationId: currentConversationId } = useParams<{
        conversationId?: string;
    }>();
    const { toast } = useToast();

    const [conversations, setConversations] = useState<ConversationListItem[]>(
        []
    );
    const [loading, setLoading] = useState(false);
    const [expanded, setExpanded] = useState(false); // Start collapsed by default
    const [hasMore, setHasMore] = useState(false);

    const loadConversations = async (limit: number, offset: number) => {
        setLoading(true);
        try {
            const data = await chatApi.getConversations(limit, offset);

            if (offset === 0) {
                setConversations(data.conversations);
            } else {
                setConversations((prev) => [...prev, ...data.conversations]);
            }

            setHasMore(offset + data.conversations.length < data.total);
        } catch (error) {
            console.error("Failed to load conversations:", error);
            toast({
                title: "Error",
                description: "Failed to load conversation history",
                variant: "destructive",
            });
        } finally {
            setLoading(false);
        }
    };

    // Load conversations on mount (even when collapsed) for instant display when expanded
    useEffect(() => {
        loadConversations(5, 0);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const handleLoadMore = () => {
        loadConversations(20, conversations.length);
    };

    const handleConversationClick = (convId: string) => {
        navigate(`/chat/${convId}`);
    };

    const handleNewChat = () => {
        navigate("/chat");
    };

    const formatDate = (dateStr: string) => {
        const date = new Date(dateStr);
        const now = new Date();
        const diffMs = now.getTime() - date.getTime();
        const diffMins = Math.floor(diffMs / 60000);
        const diffHours = Math.floor(diffMs / 3600000);
        const diffDays = Math.floor(diffMs / 86400000);

        if (diffMins < 1) return "Just now";
        if (diffMins < 60) return `${diffMins}m ago`;
        if (diffHours < 24) return `${diffHours}h ago`;
        if (diffDays < 7) return `${diffDays}d ago`;

        return date.toLocaleDateString("en-US", {
            month: "short",
            day: "numeric",
        });
    };

    if (collapsed) {
        // Collapsed sidebar - show icon only, matching other sidebar buttons
        return (
            <Button
                variant="ghost"
                className={cn(
                    "w-full justify-center px-2 text-slate-600 hover:text-slate-900 hover:bg-slate-100"
                )}
                onClick={() => setExpanded(!expanded)}
                title="Chat History"
                aria-label="Chat History"
            >
                <History className="w-4 h-4" />
            </Button>
        );
    }

    return (
        <div className="w-full">
            <div className="flex items-center gap-1">
                <Button
                    variant="ghost"
                    className="flex-1 justify-start h-9 text-slate-700 hover:text-slate-900 hover:bg-slate-100/80 font-medium"
                    onClick={() => setExpanded(!expanded)}
                >
                    <History className="w-4 h-4 mr-3 text-slate-500" />
                    <span className="flex-1 text-left">History</span>
                    {loading && conversations.length === 0 ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-400" />
                    ) : expanded ? (
                        <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                    ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                    )}
                </Button>
                <Button
                    variant="ghost"
                    size="icon"
                    className="h-9 w-8 text-slate-500 hover:text-emerald-700 hover:bg-emerald-50 shrink-0"
                    onClick={handleNewChat}
                    title="New AI chat"
                    aria-label="Start new AI chat"
                >
                    <Plus className="w-4 h-4" />
                </Button>
            </div>

            {expanded && (
                <div className="mt-1 space-y-1 max-h-[380px] overflow-y-auto scrollbar-thin pr-0.5">
                    {loading && conversations.length === 0 ? (
                        <div className="flex items-center justify-center py-6">
                            <Loader2 className="w-4 h-4 animate-spin text-slate-400" />
                        </div>
                    ) : conversations.length === 0 ? (
                        <div className="text-center py-6 px-3">
                            <MessageSquare className="w-6 h-6 mx-auto mb-1.5 text-slate-300" />
                            <p className="text-xs text-slate-500">
                                No conversations yet
                            </p>
                        </div>
                    ) : (
                        <>
                            {conversations.map((conv) => {
                                const isActive =
                                    conv.id === currentConversationId;
                                return (
                                    <button
                                        key={conv.id}
                                        type="button"
                                        onClick={() =>
                                            handleConversationClick(conv.id)
                                        }
                                        className={cn(
                                            "w-full text-left px-3 py-2 rounded-lg transition-colors border",
                                            "focus:outline-none focus:ring-2 focus:ring-emerald-500/20",
                                            isActive
                                                ? "bg-emerald-50 border-emerald-200/80 text-emerald-950"
                                                : "border-transparent hover:bg-slate-100 text-slate-800"
                                        )}
                                    >
                                        <div className="flex items-center justify-between gap-2 mb-0.5">
                                            <span className="text-xs font-semibold truncate flex-1 text-slate-900">
                                                {conv.title ||
                                                    "New Conversation"}
                                            </span>
                                            <span className="text-[11px] text-slate-500 shrink-0">
                                                {formatDate(
                                                    conv.last_message_at ||
                                                        conv.created_at
                                                )}
                                            </span>
                                        </div>
                                        {conv.last_message_preview && (
                                            <p className="text-xs text-slate-500 line-clamp-2 leading-snug">
                                                {conv.last_message_preview}
                                            </p>
                                        )}
                                    </button>
                                );
                            })}

                            {hasMore && (
                                <div className="px-1 pt-1.5">
                                    <Button
                                        variant="outline"
                                        size="sm"
                                        className="w-full text-xs text-slate-700 hover:bg-slate-50"
                                        onClick={handleLoadMore}
                                        disabled={loading}
                                    >
                                        {loading ? (
                                            <>
                                                <Loader2 className="w-3 h-3 mr-2 animate-spin" />
                                                Loading more...
                                            </>
                                        ) : (
                                            <>
                                                <ChevronDown className="w-3 h-3 mr-1" />
                                                Show More
                                            </>
                                        )}
                                    </Button>
                                </div>
                            )}
                        </>
                    )}
                </div>
            )}
        </div>
    );
}
