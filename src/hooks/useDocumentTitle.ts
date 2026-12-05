import { useEffect } from "react";

export function useDocumentTitle(title: string) {
  useEffect(() => {
    document.title = title ? `${title} · MATRIX` : "MATRIX — Your next job. Already in motion.";
  }, [title]);
}
