import { useState, useEffect } from "react";
import axios from "axios";
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authApi } from "@/lib/api";
import { useToast } from "@/hooks/use-toast";
import { Mail, Lock, User, Sparkles } from "lucide-react";

interface AuthModalProps {
    open: boolean;
    onClose: () => void;
    mode: "login" | "signup";
    onSuccess: () => void;
}

export default function AuthModal({
    open,
    onClose,
    mode: initialMode,
    onSuccess,
}: AuthModalProps) {
    const [mode, setMode] = useState(initialMode);
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [name, setName] = useState("");
    const [loading, setLoading] = useState(false);
    const { toast } = useToast();

    useEffect(() => {
        setMode(initialMode);
    }, [initialMode]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);

        try {
            if (mode === "signup") {
                await authApi.register(email, password, name, true);
                try {
                    await authApi.login(email, password);
                    toast({
                        title: "Welcome to MerchantHQ!",
                        description: "Your workspace is ready—let's tailor it to your business.",
                    });
                    onSuccess();
                    onClose();
                } catch {
                    toast({
                        title: "Account created!",
                        description: "Please log in with your credentials.",
                    });
                    setMode("login");
                }
            } else {
                await authApi.login(email, password);
                toast({
                    title: "Welcome back!",
                    description: "Successfully logged in.",
                });
                onSuccess();
                onClose();
            }
        } catch (error: unknown) {
            const message = axios.isAxiosError(error)
                ? error.response?.data?.detail ?? error.message
                : "Authentication failed";
            toast({
                title: "Error",
                description: message,
                variant: "destructive",
            });
        } finally {
            setLoading(false);
        }
    };

    const handleDemoLogin = async () => {
        setLoading(true);
        try {
            await authApi.login("demo@merchanthq.app", "MerchantDemo123!");
            toast({
                title: "Demo workspace ready",
                description: "Signed in as the seeded Demo Store.",
            });
            onSuccess();
            onClose();
        } catch (error: unknown) {
            const message = axios.isAxiosError(error)
                ? error.response?.data?.detail ?? error.message
                : "Demo login failed";
            toast({
                title: "Error",
                description: message,
                variant: "destructive",
            });
        } finally {
            setLoading(false);
        }
    };

    const handleGoogleLogin = async () => {
        try {
            const { auth_url } = await authApi.googleAuthUrl();
            if (!auth_url) {
                toast({
                    title: "Configuration Error",
                    description:
                        "Google OAuth is not configured. Please use email sign in or Try Demo Store.",
                    variant: "destructive",
                });
                return;
            }
            window.location.href = auth_url;
        } catch {
            toast({
                title: "Error",
                description: "Failed to initiate Google login",
                variant: "destructive",
            });
        }
    };

    return (
        <Dialog open={open} onOpenChange={onClose}>
            <DialogContent className="glass max-w-md">
                <DialogHeader>
                    <DialogTitle className="text-2xl font-bold text-center">
                        {mode === "login" ? "Welcome Back" : "Create Account"}
                    </DialogTitle>
                </DialogHeader>

                <form onSubmit={handleSubmit} className="space-y-4 mt-4">
                    {mode === "signup" && (
                        <div className="space-y-2">
                            <Label
                                htmlFor="name"
                                className="flex items-center gap-2"
                            >
                                <User className="w-4 h-4" />
                                Name
                            </Label>
                            <Input
                                id="name"
                                type="text"
                                value={name}
                                onChange={(e) => setName(e.target.value)}
                                placeholder="Your name"
                                className="glass"
                            />
                        </div>
                    )}

                    <div className="space-y-2">
                        <Label
                            htmlFor="email"
                            className="flex items-center gap-2"
                        >
                            <Mail className="w-4 h-4" />
                            Email
                        </Label>
                        <Input
                            id="email"
                            type="email"
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                            placeholder="your@email.com"
                            required
                            className="glass"
                        />
                    </div>

                    <div className="space-y-2">
                        <Label
                            htmlFor="password"
                            className="flex items-center gap-2"
                        >
                            <Lock className="w-4 h-4" />
                            Password
                        </Label>
                        <Input
                            id="password"
                            type="password"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            placeholder="••••••••"
                            required
                            minLength={8}
                            className="glass"
                        />
                    </div>

                    <Button type="submit" className="w-full" disabled={loading}>
                        {loading
                            ? "Loading..."
                            : mode === "login"
                              ? "Sign In"
                              : "Sign Up"}
                    </Button>

                    <Button
                        type="button"
                        variant="secondary"
                        className="w-full gap-2"
                        onClick={handleDemoLogin}
                        disabled={loading}
                    >
                        <Sparkles className="w-4 h-4 text-emerald-600" />
                        Try Demo Store
                    </Button>

                    <div className="relative">
                        <div className="absolute inset-0 flex items-center">
                            <span className="w-full border-t" />
                        </div>
                        <div className="relative flex justify-center text-xs uppercase">
                            <span className="bg-background px-2 text-muted-foreground">
                                Or continue with
                            </span>
                        </div>
                    </div>

                    <Button
                        type="button"
                        variant="outline"
                        className="w-full glass"
                        onClick={handleGoogleLogin}
                    >
                        <svg className="w-5 h-5 mr-2" viewBox="0 0 24 24">
                            <path
                                fill="currentColor"
                                d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                            />
                            <path
                                fill="currentColor"
                                d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                            />
                            <path
                                fill="currentColor"
                                d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                            />
                            <path
                                fill="currentColor"
                                d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                            />
                        </svg>
                        Google
                    </Button>

                    <p className="text-center text-sm text-muted-foreground">
                        {mode === "login"
                            ? "Don't have an account? "
                            : "Already have an account? "}
                        <button
                            type="button"
                            onClick={() =>
                                setMode(mode === "login" ? "signup" : "login")
                            }
                            className="text-primary hover:underline font-medium"
                        >
                            {mode === "login" ? "Sign up" : "Sign in"}
                        </button>
                    </p>
                </form>
            </DialogContent>
        </Dialog>
    );
}
