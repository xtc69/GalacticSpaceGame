import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    const serviceWorkerUrl = new URL(
      `${import.meta.env.BASE_URL}sw.js`,
      window.location.href,
    ).href;
    if (import.meta.env.PROD) {
      navigator.serviceWorker.register(serviceWorkerUrl).catch((error: unknown) => {
        console.error("Service worker registration failed", error);
      });
      return;
    }

    navigator.serviceWorker.getRegistrations()
      .then((registrations) =>
        Promise.all(
          registrations
            .filter((registration) =>
              [registration.active, registration.installing, registration.waiting]
                .some((worker) => worker?.scriptURL === serviceWorkerUrl),
            )
            .map((registration) => registration.unregister()),
        ),
      )
      .catch((error: unknown) => {
        console.error("Failed to unregister development service worker", error);
      });
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
