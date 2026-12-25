"use client";

import { Button, Card, Empty } from "@/components/ui";

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <Card>
      <Empty title="This page could not be loaded" action={<Button onClick={reset}>Try again</Button>}>
        The server could not load this data. Nothing was changed. If it keeps happening, check that the database is running.
      </Empty>
    </Card>
  );
}
