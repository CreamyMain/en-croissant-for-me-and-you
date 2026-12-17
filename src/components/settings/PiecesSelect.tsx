import {
  ActionIcon,
  Box,
  Button,
  Combobox,
  Flex,
  Group,
  Input,
  InputBase,
  ScrollArea,
  Stack,
  Text,
  Tooltip,
  useCombobox,
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { IconFolder, IconTrash, IconUpload } from "@tabler/icons-react";
import { ask, open } from "@tauri-apps/plugin-dialog";
import { openPath } from "@tauri-apps/plugin-opener";
import { useAtom } from "jotai";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { is3dAtom, pieceSetAtom } from "@/state/atoms";
import { useCustomAssets, useReloadCustomAssets } from "@/state/customAssets";
import {
  CUSTOM_PIECE_PREFIX,
  getCustomDir,
  importPieceSet,
  PIECE_FILES,
  removePieceSet,
} from "@/utils/customAssets";
import PieceComponent from "../common/Piece";

// The 12 file names a piece set needs, for the import help text.
const PIECE_FILE_NAMES = PIECE_FILES.map(([base]) => base).join(", ");

type Item = {
  label: string;
  value: string;
};

const pieceSets2d: Item[] = [
  { label: "Alpha", value: "alpha" },
  { label: "Anarcandy", value: "anarcandy" },
  { label: "California", value: "california" },
  { label: "Cardinal", value: "cardinal" },
  { label: "Cburnett", value: "cburnett" },
  { label: "Chess7", value: "chess7" },
  { label: "Chessnut", value: "chessnut" },
  { label: "Companion", value: "companion" },
  { label: "Disguised", value: "disguised" },
  { label: "Dubrovny", value: "dubrovny" },
  { label: "Fantasy", value: "fantasy" },
  { label: "Fresca", value: "fresca" },
  { label: "Gioco", value: "gioco" },
  { label: "Governor", value: "governor" },
  { label: "Horsey", value: "horsey" },
  { label: "ICpieces", value: "icpieces" },
  { label: "Kiwen Suwi", value: "kiwen-suwi" },
  { label: "Kosal", value: "kosal" },
  { label: "Leipzig", value: "leipzig" },
  { label: "Letter", value: "letter" },
  { label: "Libra", value: "libra" },
  { label: "Maestro", value: "maestro" },
  { label: "Merida", value: "merida" },
  { label: "Pirouetti", value: "pirouetti" },
  { label: "Pixel", value: "pixel" },
  { label: "Reillycraig", value: "reillycraig" },
  { label: "Riohacha", value: "riohacha" },
  { label: "Shapes", value: "shapes" },
  { label: "Spatial", value: "spatial" },
  { label: "Staunty", value: "staunty" },
  { label: "Tatiana", value: "tatiana" },
];

const pieceSets3d = [
  { label: "Basic", value: "Basic" },
  { label: "CubesAndPi", value: "CubesAndPi" },
  { label: "Experimental", value: "Experimental" },
  { label: "Glass", value: "Glass" },
  { label: "Metal", value: "Metal" },
  { label: "ModernJade", value: "ModernJade" },
  { label: "ModernWood", value: "ModernWood" },
  { label: "RedVBlue", value: "RedVBlue" },
  { label: "Staunton", value: "Staunton" },
  { label: "Trimmed", value: "Trimmed" },
  { label: "Wood", value: "Wood" },
];

function DisplayPieces() {
  const pieces = ["rook", "knight", "bishop", "queen", "king", "pawn"] as const;
  return (
    <Flex gap="xs">
      {pieces.map((role, index) => (
        <Box key={index} h="2.5rem" w="2.5rem">
          <PieceComponent piece={{ color: "white", role }} />
        </Box>
      ))}
    </Flex>
  );
}

export default function PiecesSelect() {
  const { t } = useTranslation();
  const combobox = useCombobox({
    onDropdownClose: () => combobox.resetSelectedOption(),
  });

  const [pieceSet, setPieceSet] = useAtom(pieceSetAtom);
  const [is3d] = useAtom(is3dAtom);

  const customAssets = useCustomAssets();
  const reloadCustomAssets = useReloadCustomAssets();
  const [importing, setImporting] = useState(false);

  // Custom sets from the app data folder, listed first.
  const pieceSets: Item[] = is3d
    ? pieceSets3d
    : [
        ...customAssets.pieceSets.map(({ label, value }) => ({
          label: `${label} (${t("Settings.Appearance.Custom")})`,
          value,
        })),
        ...pieceSets2d,
      ];

  const selectedCustomName =
    !is3d && pieceSet.startsWith(CUSTOM_PIECE_PREFIX)
      ? pieceSet.slice(CUSTOM_PIECE_PREFIX.length)
      : null;

  async function importSet() {
    const folder = await open({
      directory: true,
      title: t("Settings.Appearance.PieceSet.Import"),
    });
    if (typeof folder !== "string") return;
    setImporting(true);
    try {
      const result = await importPieceSet(folder);
      if ("missing" in result) {
        notifications.show({
          color: "red",
          title: t("Settings.Appearance.PieceSet.ImportFailed"),
          message: t("Settings.Appearance.PieceSet.MissingFiles", {
            files: result.missing.join(", "),
          }),
        });
        return;
      }
      await reloadCustomAssets();
      setPieceSet(result.value);
      notifications.show({
        color: "green",
        title: t("Settings.Appearance.PieceSet.Imported"),
        message: result.value.slice(CUSTOM_PIECE_PREFIX.length),
      });
    } catch (error) {
      notifications.show({
        color: "red",
        title: t("Settings.Appearance.PieceSet.ImportFailed"),
        message: String(error),
      });
    } finally {
      setImporting(false);
    }
  }

  async function removeSelectedSet() {
    if (!selectedCustomName) return;
    const confirmed = await ask(
      t("Settings.Appearance.PieceSet.RemoveConfirm", { name: selectedCustomName }),
      { title: t("Settings.Appearance.PieceSet.Remove"), kind: "warning" },
    );
    if (!confirmed) return;
    await removePieceSet(selectedCustomName);
    setPieceSet("staunty");
    await reloadCustomAssets();
  }

  const options = pieceSets.map((item) => (
    <Combobox.Option
      value={item.value}
      key={item.value}
      onMouseOver={() => setPieceSet(item.value)}
    >
      <Text fz="sm" fw={500}>
        {item.label}
      </Text>
    </Combobox.Option>
  ));

  const selected = pieceSets.find((p) => p.value === pieceSet);

  // Reset to default when switching modes if current value doesn't exist.
  // Wait until the custom folder has been read, and leave old "private:" values
  // for App to rename, so a saved custom set isn't thrown away.
  const waiting = !customAssets.loaded || pieceSet.startsWith("private:");
  const fallback = pieceSets[0].value;
  useEffect(() => {
    if (!waiting && !selected && pieceSet) {
      setPieceSet(fallback);
    }
  }, [is3d, waiting, selected, pieceSet, fallback, setPieceSet]);

  return (
    <Stack gap="xs" align="flex-end">
      <Flex justify="space-between" align="center" gap="md">
        <DisplayPieces />
        <Combobox
          store={combobox}
          withinPortal={false}
          onOptionSubmit={(val) => {
            setPieceSet(val);
            combobox.closeDropdown();
          }}
        >
          <Combobox.Target>
            <InputBase
              component="button"
              type="button"
              pointer
              onClick={() => combobox.toggleDropdown()}
              multiline
              w="10rem"
            >
              {selected ? (
                <Text fz="sm" fw={500}>
                  {selected.label}
                </Text>
              ) : (
                <Input.Placeholder>{t("Common.PickValue")}</Input.Placeholder>
              )}
            </InputBase>
          </Combobox.Target>

          <Combobox.Dropdown>
            <Combobox.Options>
              <ScrollArea.Autosize mah={200} type="always" scrollbars="y">
                {options}
              </ScrollArea.Autosize>
            </Combobox.Options>
          </Combobox.Dropdown>
        </Combobox>
      </Flex>
      {!is3d && (
        <Group gap="xs">
          {selectedCustomName && (
            <Tooltip label={t("Settings.Appearance.PieceSet.Remove")}>
              <ActionIcon
                variant="subtle"
                color="red"
                onClick={() => void removeSelectedSet()}
                aria-label={t("Settings.Appearance.PieceSet.Remove")}
              >
                <IconTrash size="1rem" />
              </ActionIcon>
            </Tooltip>
          )}
          <Tooltip label={t("Settings.Appearance.OpenCustomFolder")}>
            <ActionIcon
              variant="subtle"
              onClick={async () => openPath(await getCustomDir("pieces"))}
              aria-label={t("Settings.Appearance.OpenCustomFolder")}
            >
              <IconFolder size="1rem" />
            </ActionIcon>
          </Tooltip>
          <Tooltip label={t("Settings.Appearance.PieceSet.Import.Desc", { files: PIECE_FILE_NAMES })} multiline w={260}>
            <Button
              size="xs"
              variant="default"
              leftSection={<IconUpload size="0.9rem" />}
              loading={importing}
              onClick={() => void importSet()}
            >
              {t("Settings.Appearance.PieceSet.Import")}
            </Button>
          </Tooltip>
        </Group>
      )}
      {!is3d &&
        customAssets.incompletePieceSets.map(({ name, missing }) => (
          <Text key={name} size="xs" c="yellow" maw={360} ta="right">
            {t("Settings.Appearance.PieceSet.Incomplete", {
              name,
              files: missing.join(", "),
            })}
          </Text>
        ))}
    </Stack>
  );
}
