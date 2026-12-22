import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@lichess-org/chessground/assets/chessground.base.css";
import "@lichess-org/chessground/assets/chessground.brown.css";
import "@lichess-org/chessground/assets/chessground.cburnett.css";
import "./board/theme.css";
import "./global.css";
import { App } from "./App.tsx";
import { connect } from "./store.ts";

const root = document.getElementById("root");
if (!root) throw new Error("Missing #root element");

connect();

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
