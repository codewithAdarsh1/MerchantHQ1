import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import Landing from "./pages/Landing";
import Dashboard from "./pages/Dashboard";
import Chat from "./pages/Chat";
import Campaigns from "./pages/Campaigns";
import Payments from "./pages/Payments";
import Automations from "./pages/Automations";
import WhatsAppOrders from "./pages/WhatsAppOrders";
import Inventory from "./pages/Inventory";
import Settings from "./pages/Settings";
import NotFound from "./pages/NotFound";
import AuthCallback from "./pages/AuthCallback";
import ProtectedRoute from "./components/ProtectedRoute";
import WaitlistGuard from "./components/WaitlistGuard";
import AdminGuard from "./components/AdminGuard";
import PrivacyPolicy from "./pages/PrivacyPolicy";
import TermsOfService from "./pages/TermsOfService";
import Waitlist from "./pages/Waitlist";
import AdminDashboard from "./pages/AdminDashboard";
import Storefront from "./pages/Storefront";
import PaymentLinkPage from "./pages/PaymentLinkPage";
import CommandPalette from "./components/CommandPalette";
import VoiceAssistant from "./components/VoiceAssistant";
import { LanguageProvider } from "./lib/i18n";

const queryClient = new QueryClient();

const App = () => (
    <QueryClientProvider client={queryClient}>
        <LanguageProvider>
            <TooltipProvider>
                <Toaster />
                <Sonner />
                <BrowserRouter>
                    <CommandPalette />
                    <VoiceAssistant />
                <Routes>
                    <Route path="/" element={<Landing />} />
                    <Route path="/auth/callback" element={<AuthCallback />} />
                    {/* Waitlist page - requires auth but NOT waitlist approval */}
                    <Route
                        path="/waitlist"
                        element={
                            <ProtectedRoute>
                                <Waitlist />
                            </ProtectedRoute>
                        }
                    />
                    {/* Admin Dashboard - requires auth and admin privileges */}
                    <Route
                        path="/admin-view"
                        element={
                            <ProtectedRoute>
                                <AdminGuard>
                                    <AdminDashboard />
                                </AdminGuard>
                            </ProtectedRoute>
                        }
                    />
                    {/* Protected routes that require waitlist approval */}
                    <Route
                        path="/dashboard"
                        element={
                            <ProtectedRoute>
                                <WaitlistGuard>
                                    <Dashboard />
                                </WaitlistGuard>
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/inventory"
                        element={
                            <ProtectedRoute>
                                <WaitlistGuard>
                                    <Inventory />
                                </WaitlistGuard>
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/chat"
                        element={
                            <ProtectedRoute>
                                <WaitlistGuard>
                                    <Chat />
                                </WaitlistGuard>
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/chat/:conversationId"
                        element={
                            <ProtectedRoute>
                                <WaitlistGuard>
                                    <Chat />
                                </WaitlistGuard>
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/campaigns"
                        element={
                            <ProtectedRoute>
                                <WaitlistGuard>
                                    <Campaigns />
                                </WaitlistGuard>
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/chat/payments"
                        element={
                            <ProtectedRoute>
                                <WaitlistGuard>
                                    <Payments />
                                </WaitlistGuard>
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/automations"
                        element={
                            <ProtectedRoute>
                                <WaitlistGuard>
                                    <Automations />
                                </WaitlistGuard>
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/whatsapp-orders"
                        element={
                            <ProtectedRoute>
                                <WaitlistGuard>
                                    <WhatsAppOrders />
                                </WaitlistGuard>
                            </ProtectedRoute>
                        }
                    />
                    <Route
                        path="/chat/sales"
                        element={<Navigate to="/whatsapp-orders" replace />}
                    />
                    <Route
                        path="/chat/accounts"
                        element={<Navigate to="/chat/payments" replace />}
                    />
                    <Route
                        path="/chat/inventory"
                        element={<Navigate to="/inventory" replace />}
                    />
                    <Route
                        path="/chat/settings"
                        element={
                            <ProtectedRoute>
                                <WaitlistGuard>
                                    <Settings />
                                </WaitlistGuard>
                            </ProtectedRoute>
                        }
                    />
                    <Route path="/store/:slug" element={<Storefront />} />
                    <Route path="/pay/:linkId" element={<PaymentLinkPage />} />
                    <Route path="/payment/status" element={<PaymentLinkPage />} />
                    {/* ADD ALL CUSTOM ROUTES ABOVE THE CATCH-ALL "*" ROUTE */}
                    <Route path="/privacy-policy" element={<PrivacyPolicy />} />
                    <Route path="/terms" element={<TermsOfService />} />
                    <Route path="*" element={<NotFound />} />
                </Routes>
            </BrowserRouter>
            </TooltipProvider>
        </LanguageProvider>
    </QueryClientProvider>
);

export default App;
