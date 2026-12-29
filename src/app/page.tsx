import { notFound } from "next/navigation";

export default async function Home() {
  if (process.env.NODE_ENV !== "development") {
    notFound();
  }

  const { ApiDocsExplorer } = await import(
    "@/src/components/api-docs-explorer"
  );

  return <ApiDocsExplorer />;
}
