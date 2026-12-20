import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

type ServerStatus = "checking" | "online" | "offline";

function App() {
  const [status, setStatus] = useState<ServerStatus>("checking");

  useEffect(() => {
    fetch("/health")
      .then((res) => setStatus(res.ok ? "online" : "offline"))
      .catch(() => setStatus("offline"));
  }, []);

  return (
    <main>
      <h1>Kibitzer</h1>
      <p>Server: {status}</p>
    </main>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("Missing #root element");

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
