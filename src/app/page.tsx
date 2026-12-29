import { notFound } from "next/navigation";
import { ApiDocsExplorer } from "@/src/components/api-docs-explorer";

export default function Home() {
  if (process.env.NODE_ENV !== "development") {
    notFound();
  }

  return <ApiDocsExplorer />;
}
