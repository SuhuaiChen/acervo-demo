import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
// Latin subsets only: the offline build is one HTML file with the fonts inlined.
import "@fontsource/bowlby-one-sc/latin-400.css";
import "@fontsource-variable/sofia-sans/wght.css";
import "../styles/global.css";
import "./staff.css";
import { StaffApp } from "./StaffApp";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <StaffApp />
  </StrictMode>,
);
