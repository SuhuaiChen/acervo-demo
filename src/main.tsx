import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource/bowlby-one-sc/400.css";
import "@fontsource-variable/sofia-sans/wght.css";
import "./styles/global.css";
import { App } from "./App";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
