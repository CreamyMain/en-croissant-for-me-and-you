import {
  ActionIcon,
  Box,
  Button,
  Group,
  SimpleGrid,
  Stack,
  Text,
  Tooltip,
  UnstyledButton,
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { IconFolder, IconUpload, IconX } from "@tabler/icons-react";
import { ask, open } from "@tauri-apps/plugin-dialog";
import { openPath } from "@tauri-apps/plugin-opener";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import MoveClassIcon, { useMoveClassLabel } from "@/components/common/MoveClassIcon";
import { useCustomAssets, useReloadCustomAssets } from "@/state/customAssets";
import {
  getCustomDir,
  IMAGE_EXTENSIONS,
  importMoveIcon,
  importMoveIconFolder,
  resetMoveIcon,
} from "@/utils/customAssets";
import { MOVE_CLASSES, type MoveClass } from "@/utils/moveClass";

// Settings → Appearance → Move icons: one tile per move label. Clicking a tile
// picks an image for it; the × puts the built-in icon back.
export default function MoveIconsSettings() {
  const { t } = useTranslation();
  const getLabel = useMoveClassLabel();
  const { moveIcons } = useCustomAssets();
  const reload = useReloadCustomAssets();
  const [busy, setBusy] = useState(false);

  const hasCustom = MOVE_CLASSES.some((moveClass) => moveIcons[moveClass]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    try {
      await action();
      await reload();
    } catch (error) {
      notifications.show({
        color: "red",
        title: t("Settings.Appearance.MoveIcons.ImportFailed"),
        message: String(error),
      });
    } finally {
      setBusy(false);
    }
  }

  async function chooseIcon(moveClass: MoveClass) {
    const file = await open({
      multiple: false,
      title: getLabel(moveClass),
      filters: [{ name: t("Settings.Appearance.Images"), extensions: [...IMAGE_EXTENSIONS] }],
    });
    if (typeof file !== "string") return;
    await run(() => importMoveIcon(moveClass, file));
  }

  async function importFolder() {
    const folder = await open({
      directory: true,
      title: t("Settings.Appearance.MoveIcons.ImportFolder"),
    });
    if (typeof folder !== "string") return;
    await run(async () => {
      const imported = await importMoveIconFolder(folder);
      if (imported.length === 0) {
        notifications.show({
          color: "yellow",
          title: t("Settings.Appearance.MoveIcons.NoneFound"),
          message: t("Settings.Appearance.MoveIcons.ImportFolder.Desc"),
        });
      } else {
        notifications.show({
          color: "green",
          title: t("Settings.Appearance.MoveIcons.Imported"),
          message: imported.map(getLabel).join(", "),
        });
      }
    });
  }

  async function resetAll() {
    const confirmed = await ask(t("Settings.Appearance.MoveIcons.ResetAllConfirm"), {
      title: t("Settings.Appearance.MoveIcons.ResetAll"),
      kind: "warning",
    });
    if (!confirmed) return;
    await run(async () => {
      for (const moveClass of MOVE_CLASSES) {
        await resetMoveIcon(moveClass);
      }
    });
  }

  return (
    <Stack gap="xs" align="flex-end">
      <SimpleGrid cols={5} spacing={6} verticalSpacing={6}>
        {MOVE_CLASSES.map((moveClass) => (
          <Box key={moveClass} pos="relative">
            <Tooltip
              label={`${getLabel(moveClass)}: ${t("Settings.Appearance.MoveIcons.Choose")}`}
            >
              <UnstyledButton
                onClick={() => void chooseIcon(moveClass)}
                disabled={busy}
                aria-label={`${getLabel(moveClass)}: ${t("Settings.Appearance.MoveIcons.Choose")}`}
                p={6}
                style={{
                  borderRadius: "var(--mantine-radius-sm)",
                  border: "1px solid var(--mantine-color-default-border)",
                }}
              >
                <MoveClassIcon moveClass={moveClass} size={28} />
              </UnstyledButton>
            </Tooltip>
            {moveIcons[moveClass] && (
              <Tooltip label={t("Settings.Appearance.MoveIcons.Reset")}>
                <ActionIcon
                  size={14}
                  radius="xl"
                  variant="filled"
                  color="gray"
                  pos="absolute"
                  top={-5}
                  right={-5}
                  disabled={busy}
                  onClick={() => void run(() => resetMoveIcon(moveClass))}
                  aria-label={`${getLabel(moveClass)}: ${t("Settings.Appearance.MoveIcons.Reset")}`}
                >
                  <IconX size={10} />
                </ActionIcon>
              </Tooltip>
            )}
          </Box>
        ))}
      </SimpleGrid>
      <Group gap="xs">
        {hasCustom && (
          <Button size="xs" variant="subtle" color="gray" disabled={busy} onClick={() => void resetAll()}>
            {t("Settings.Appearance.MoveIcons.ResetAll")}
          </Button>
        )}
        <Tooltip label={t("Settings.Appearance.OpenCustomFolder")}>
          <ActionIcon
            variant="subtle"
            onClick={async () => openPath(await getCustomDir("move-icons"))}
            aria-label={t("Settings.Appearance.OpenCustomFolder")}
          >
            <IconFolder size="1rem" />
          </ActionIcon>
        </Tooltip>
        <Tooltip label={t("Settings.Appearance.MoveIcons.ImportFolder.Desc")} multiline w={260}>
          <Button
            size="xs"
            variant="default"
            leftSection={<IconUpload size="0.9rem" />}
            loading={busy}
            onClick={() => void importFolder()}
          >
            {t("Settings.Appearance.MoveIcons.ImportFolder")}
          </Button>
        </Tooltip>
      </Group>
      <Text size="xs" c="dimmed">
        {t("Settings.Appearance.MoveIcons.Hint")}
      </Text>
    </Stack>
  );
}
