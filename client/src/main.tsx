import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import "leaflet/dist/leaflet.css";
import "./index.css";
import App from "./App.tsx";
import { AuthProvider, useAuth } from "./auth.tsx";
import { LiveProvider } from "./live.tsx";

/** Nothing (not even the live stream) before a session exists (opened automatically). */
function Gate() {
  const { status } = useAuth();
  if (status === "loading") return <div className="loading">Connexion au cockpit…</div>;
  if (status === "error") return <div className="loading">Serveur injoignable : nouvelle tentative…</div>;
  return (
    <LiveProvider>
      <App />
    </LiveProvider>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <Gate />
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
);
