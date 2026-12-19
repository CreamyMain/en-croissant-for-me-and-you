import { Button, Paper, Select, Stack, Text } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { resolve } from "@tauri-apps/api/path";
import { useSetAtom } from "jotai";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import useSWR from "swr";
import { commands } from "@/bindings";
import { GM_DB_NAME, gmSourceDbAtom, refreshGmDbAtom } from "@/state/atoms";
import { getDatabases } from "@/utils/db";
import { getDatabasesDir } from "@/utils/directories";

function GmDatabaseSetup() {
  const { t } = useTranslation();
  const { data: databases } = useSWR("databases", () => getDatabases());
  const setGmSource = useSetAtom(gmSourceDbAtom);
  const refreshGmDb = useSetAtom(refreshGmDbAtom);
  const [picked, setPicked] = useState<string | null>(null);
  const [building, setBuilding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sources = (databases ?? [])
    .flatMap((db) => (db.type === "success" ? [db] : []))
    .sort((a, b) => Number(b.game_count) - Number(a.game_count));
  const source = picked ?? sources[0]?.file ?? null;

  async function build() {
    if (!source) return;
    setBuilding(true);
    setError(null);
    try {
      const destination = await resolve(await getDatabasesDir(), GM_DB_NAME);
      const result = await commands.buildGmDatabase(source, destination);
      if (result.status === "error") throw new Error(result.error);
      setGmSource(source);
      notifications.show({
        message: t("Board.Practice.Build.GmDbBuilt", { count: result.data }),
        color: "green",
      });
      refreshGmDb();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBuilding(false);
    }
  }

  if (sources.length === 0) return null;

  return (
    <Paper p="sm" my="sm" withBorder>
      <Stack gap="xs">
        <Text fz="sm" fw={600}>
          {t("Board.Practice.Build.LearnOpening")}
        </Text>
        <Text fz="xs" c="dimmed">
          {t("Board.Practice.Build.BuildGmDbDesc")}
        </Text>
        <Select
          size="xs"
          label={t("Board.Practice.Build.SourceDb")}
          data={sources.map((db) => ({ value: db.file, label: db.title }))}
          value={source}
          onChange={setPicked}
          allowDeselect={false}
          disabled={building}
        />
        {error && (
          <Text fz="xs" c="red">
            {error}
          </Text>
        )}
        <Button size="xs" onClick={build} loading={building}>
          {t("Board.Practice.Build.BuildGmDb")}
        </Button>
      </Stack>
    </Paper>
  );
}

export default GmDatabaseSetup;
