import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Group,
  Loader,
  Paper,
  Progress,
  ScrollArea,
  SegmentedControl,
  Select,
  Stack,
  Text,
  UnstyledButton,
} from "@mantine/core";
import { useDebouncedValue } from "@mantine/hooks";
import { IconInfoCircle, IconX } from "@tabler/icons-react";
import { useNavigate } from "@tanstack/react-router";
import { useAtomValue, useSetAtom } from "jotai";
import { useContext, useEffect, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import useSWRImmutable from "swr/immutable";
import { useStore } from "zustand";
import { commands, type NormalizedGame } from "@/bindings";
import { TreeStateContext } from "@/components/common/TreeStateContext";
import { useProgress } from "@/hooks/useProgress";
import { activeTabAtom, gmSourceDbAtom, referenceDbAtom, tabsAtom } from "@/state/atoms";
import {
  commonStart,
  hasNewMoves,
  lineFens,
  type MyPosition,
  type Size,
  startsForOpening,
} from "@/utils/openingLearner";
import { createTab } from "@/utils/tabs";
import { unwrap } from "@/utils/unwrap";
import { useOpeningPlan } from "./useOpeningPlan";

function formatLine(line: string[]): string {
  return line.map((san, ply) => (ply % 2 === 0 ? `${ply / 2 + 1}.${san}` : san)).join(" ");
}

function formatMove(ply: number, san: string): string {
  return `${Math.floor(ply / 2) + 1}${ply % 2 === 0 ? "." : "..."}${san}`;
}

/** Groups positions under the most specific opening name their line has reached. */
async function groupByName(positions: MyPosition[]): Promise<[string, MyPosition[]][]> {
  const names = await Promise.all(
    positions.map(async ({ line, move }) => {
      const result = await commands.getOpeningFromFens(lineFens([...line, move]));
      return result.status === "ok" ? result.data : "";
    }),
  );
  const groups = new Map<string, MyPosition[]>();
  positions.forEach((position, index) => {
    const group = groups.get(names[index]);
    if (group) group.push(position);
    else groups.set(names[index], [position]);
  });
  return [...groups];
}

function OpeningLearner({
  db,
  gapPath,
  onClose,
  onActiveChange,
}: {
  db: string;
  /** Fills a gap in the repertoire instead of starting a new opening. */
  gapPath?: number[];
  onClose?: () => void;
  onActiveChange?: (active: boolean) => void;
}) {
  const { t } = useTranslation();
  const store = useContext(TreeStateContext)!;
  const root = useStore(store, (s) => s.root);
  const color = useStore(store, (s) => s.headers.orientation) || "white";
  const addLines = useStore(store, (s) => s.addLines);
  const setStart = useStore(store, (s) => s.setStart);
  const goToMove = useStore(store, (s) => s.goToMove);
  const id = `opening-learner-${useId()}`;

  const [size, setSize] = useState<Size>("standard");
  const [openingStarts, setOpeningStarts] = useState<string[][] | null>(null);
  const [choices, setChoices] = useState<Map<string, string>>(new Map());

  const gapLine = useMemo(() => {
    if (!gapPath) return null;
    const line: string[] = [];
    let node = root;
    for (const index of gapPath) {
      node = node.children[index];
      if (!node?.san) return null;
      line.push(node.san);
    }
    return line;
  }, [gapPath, root]);
  const starts = useMemo(
    () => (gapPath ? gapLine && [gapLine] : openingStarts),
    [gapPath, gapLine, openingStarts],
  );

  const active = starts !== null;
  useEffect(() => onActiveChange?.(active), [active, onActiveChange]);

  const { runId, plan, status, unsound, failed, lichessUnavailable, retry } = useOpeningPlan({
    id,
    db,
    root,
    color,
    size,
    starts,
    gapPath,
    choices,
  });
  const { progress } = useProgress(runId);

  const toLearn = useMemo(
    () => plan?.positions.filter((position) => !position.fromRepertoire) ?? [],
    [plan],
  );
  const { data: groups } = useSWRImmutable(
    toLearn.length > 0
      ? ["opening-groups", toLearn.map((p) => [...p.line, p.move].join(" ")).join("|")]
      : null,
    () => groupByName(toLearn),
    { keepPreviousData: true },
  );

  const canAdd = useMemo(() => plan !== null && hasNewMoves(root, plan.lines), [plan, root]);

  function add() {
    if (!plan || !starts) return;
    addLines(plan.lines);
    // The shared beginning is the only line so far, so its path is all zeros.
    if (!gapPath) {
      const start = commonStart(starts).map(() => 0);
      setStart(start);
      goToMove(start);
    }
    onClose?.();
  }

  return (
    <Paper
      p="sm"
      my="sm"
      withBorder
      style={active ? { flex: 1, minHeight: 360, display: "flex", flexDirection: "column" } : {}}
    >
      <Stack gap="xs" style={active ? { flex: 1, minHeight: 0 } : {}}>
        <Group justify="space-between" wrap="nowrap">
          <Text fz="sm" fw={600}>
            {gapLine
              ? t("Board.Practice.Build.FillingGap", {
                  move: gapLine.length
                    ? formatMove(gapLine.length - 1, gapLine[gapLine.length - 1])
                    : "",
                })
              : t("Board.Practice.Build.LearnOpening")}
          </Text>
          {onClose && (
            <ActionIcon
              size="sm"
              variant="subtle"
              color="gray"
              onClick={onClose}
              aria-label={t("Common.Cancel")}
            >
              <IconX size={14} />
            </ActionIcon>
          )}
        </Group>

        {!gapPath && (
          <>
            {!active && (
              <Text fz="xs" c="dimmed">
                {t("Board.Practice.Build.LearnOpeningDesc", {
                  color: color === "white" ? t("Fen.White") : t("Fen.Black"),
                })}
              </Text>
            )}
            <OpeningSelect
              onChange={(next) => {
                setOpeningStarts(next);
                setChoices(new Map());
              }}
            />
          </>
        )}
        <SegmentedControl
          size="xs"
          fullWidth
          aria-label={t("Board.Practice.Build.Size")}
          value={size}
          onChange={(value) => setSize(value as Size)}
          data={[
            { value: "essentials", label: t("Board.Practice.Build.Size.Essentials") },
            { value: "standard", label: t("Board.Practice.Build.Size.Standard") },
            { value: "deep", label: t("Board.Practice.Build.Size.Deep") },
          ]}
        />

        {failed && (
          <Alert color="red" icon={<IconInfoCircle />}>
            <Stack gap="xs" align="start">
              <Text fz="sm">{t("Board.Practice.Build.LookupError")}</Text>
              <Button size="xs" variant="light" color="red" onClick={retry}>
                {t("Board.Practice.Build.Retry")}
              </Button>
            </Stack>
          </Alert>
        )}
        {active && !plan && !failed && (
          <Group justify="center" py="md" gap="xs">
            <Loader size="sm" />
            <Text fz="xs" c="dimmed">
              {t("Board.Practice.Build.LookingUp")}
            </Text>
          </Group>
        )}

        {active && plan && (
          <>
            {toLearn.length > 0 ? (
              <Group gap="md">
                <Text fz="sm" fw={500}>
                  {t("Board.Practice.Build.PositionsToLearn", { count: toLearn.length })}
                </Text>
                <Text fz="sm" c="dimmed">
                  {t("Board.Practice.Build.CoversReplies", {
                    percent: Math.floor(plan.replyCoverage * 100),
                  })}
                </Text>
              </Group>
            ) : (
              <Text fz="sm">
                {canAdd
                  ? t("Board.Practice.Build.OnlyLinks")
                  : t("Board.Practice.Build.NoNewMoves")}
              </Text>
            )}
            {lichessUnavailable && (
              <Text fz="xs" c="yellow">
                {t("Board.Practice.Build.LichessUnavailable")}
              </Text>
            )}
            <ScrollArea style={{ flex: 1, minHeight: 0 }}>
              {toLearn.length > 0 &&
                groups?.map(([name, positions]) => (
                  <Stack key={name} gap={0} mb="xs">
                    <Text fz="xs" fw={600} c="dimmed">
                      {name}
                    </Text>
                    {positions.map((position) => (
                      <PositionRow
                        key={position.key}
                        position={position}
                        unsound={unsound.has(position.key)}
                        canChoose={status !== null}
                        onChoose={(san) =>
                          setChoices((current) => new Map(current).set(position.key, san))
                        }
                      />
                    ))}
                  </Stack>
                ))}
            </ScrollArea>
            {status === null && (
              <Stack gap={4}>
                <Text fz="xs" c="dimmed">
                  {t("Board.Practice.Build.CheckingMoves")}
                </Text>
                <Progress value={progress} size="sm" />
              </Stack>
            )}
            {toLearn.length > 0 && (status === "unchecked" || status === "partly") && (
              <Text fz="xs" c="yellow">
                {status === "unchecked"
                  ? t("Board.Practice.Build.NotChecked")
                  : t("Board.Practice.Build.PartlyChecked")}
              </Text>
            )}
            <Button size="xs" onClick={add} disabled={status === null || !canAdd}>
              {t("Board.Practice.Build.AddToRepertoire")}
            </Button>
          </>
        )}
      </Stack>
    </Paper>
  );
}

function OpeningSelect({ onChange }: { onChange: (starts: string[][] | null) => void }) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const [name, setName] = useState<string | null>(null);
  const [query] = useDebouncedValue(search.trim(), 150);
  const { data, isLoading } = useSWRImmutable(
    query ? ["search-learnable-openings", query] : null,
    ([, query]) => commands.searchLearnableOpenings(query),
    { keepPreviousData: true },
  );
  const names = [...new Set([...(name ? [name] : []), ...(data ?? [])])];

  async function pick(next: string | null) {
    setName(next);
    onChange(next ? startsForOpening(next, unwrap(await commands.getOpeningFromName(next))) : null);
  }

  return (
    <Select
      size="xs"
      searchable
      clearable
      placeholder={t("Board.Practice.Build.OpeningSearch")}
      aria-label={t("Board.Practice.Build.LearnOpening")}
      data={names}
      nothingFoundMessage={
        query && !isLoading ? t("Board.Practice.Build.NoOpeningFound") : undefined
      }
      filter={({ options }) => options}
      value={name}
      onChange={pick}
      searchValue={search}
      onSearchChange={setSearch}
      rightSection={isLoading ? <Loader size={14} /> : undefined}
    />
  );
}

function PositionRow({
  position,
  unsound,
  canChoose,
  onChoose,
}: {
  position: MyPosition;
  unsound: boolean;
  canChoose: boolean;
  onChoose: (san: string) => void;
}) {
  const { t } = useTranslation();
  const [opened, setOpened] = useState(false);
  const { line, move, candidates, closeCall, stopsHere, source } = position;

  return (
    <Stack gap={4} py={6} style={{ borderBottom: "1px solid var(--mantine-color-default-border)" }}>
      <UnstyledButton onClick={() => setOpened((o) => !o)} aria-expanded={opened}>
        <Group justify="space-between" wrap="nowrap" gap="xs">
          <Text fz="xs" c="dimmed" style={{ flex: 1, minWidth: 0 }}>
            {formatLine(line)}{" "}
            <Text span fz="sm" fw={700} c="var(--mantine-color-text)">
              {formatMove(line.length, move)}
            </Text>
          </Text>
          <Group gap={4} wrap="nowrap">
            {unsound && (
              <Badge size="xs" color="orange" variant="light">
                {t("Board.Practice.Build.BestAvailable")}
              </Badge>
            )}
            {closeCall && (
              <Badge size="xs" color="blue" variant="light">
                {t("Board.Practice.Build.CloseCall")}
              </Badge>
            )}
            {stopsHere && (
              <Badge size="xs" color="gray" variant="light">
                {t("Board.Practice.Build.StopsHere")}
              </Badge>
            )}
            <Badge size="xs" color={source === "gm" ? "green" : "grape"} variant="light">
              {source === "gm"
                ? t("Board.Practice.Build.SourceGm")
                : t("Board.Practice.Build.SourceMasters")}
            </Badge>
          </Group>
        </Group>
      </UnstyledButton>
      {opened && (
        <Stack gap="xs" pl="sm" pb="xs">
          {closeCall && (
            <Stack gap={4} align="start">
              <Text fz="xs">{t("Board.Practice.Build.ChooseMove")}</Text>
              <SegmentedControl
                size="xs"
                disabled={!canChoose}
                value={move}
                onChange={onChoose}
                data={candidates
                  .slice(0, 2)
                  .map(({ san, games }) => ({ value: san, label: `${san} (${games})` }))}
              />
            </Stack>
          )}
          <FamousMoves fen={position.fen} />
        </Stack>
      )}
    </Stack>
  );
}

function FamousMoves({ fen }: { fen: string }) {
  const { t } = useTranslation();
  const gmSource = useAtomValue(gmSourceDbAtom);
  const referenceDb = useAtomValue(referenceDbAtom);
  const files = [gmSource, referenceDb].filter((file) => file !== null);
  const { data, error, isLoading } = useSWRImmutable(
    files.length > 0 ? ["famous-moves", fen, ...files] : null,
    async ([, fen, ...files]) => {
      let error = "";
      // The source may have been deleted since the GM database was built.
      for (const file of files) {
        const result = await commands.famousMoves(file, fen);
        if (result.status === "ok") return { ...result.data, file };
        error = result.error;
      }
      throw new Error(error);
    },
  );
  const navigate = useNavigate();
  const setTabs = useSetAtom(tabsAtom);
  const setActiveTab = useSetAtom(activeTabAtom);

  if (files.length === 0) return null;
  if (isLoading) return <Loader size="xs" />;
  if (error || !data) {
    return (
      <Text fz="xs" c="red">
        {t("Board.Practice.Build.LookupError")}
      </Text>
    );
  }

  const players = new Map<string, string[]>();
  for (const { player, san, total } of data.moves) {
    players.set(player, [...(players.get(player) ?? []), `${san} (${total})`]);
  }

  const { file } = data;
  function open(game: NormalizedGame) {
    createTab({
      tab: { name: `${game.white} - ${game.black}`, type: "analysis" },
      setTabs,
      setActiveTab,
      pgn: game.moves,
      headers: game,
      gameOrigin: { kind: "database", database: file, gameId: game.id },
    });
    navigate({ to: "/" });
  }

  return (
    <Stack gap={4}>
      <Text fz="xs" fw={600}>
        {t("Board.Practice.Build.FamousPlayers")}
      </Text>
      {players.size === 0 && (
        <Text fz="xs" c="dimmed">
          {t("Board.Practice.Build.NoFamousGames")}
        </Text>
      )}
      {[...players].map(([player, moves]) => (
        <Text key={player} fz="xs">
          {player}: {moves.join(", ")}
        </Text>
      ))}
      {data.games.length > 0 && (
        <Text fz="xs" fw={600} mt={4}>
          {t("Board.Practice.Build.ModelGames")}
        </Text>
      )}
      {data.games.map((game) => (
        <UnstyledButton key={game.id} onClick={() => open(game)}>
          <Text fz="xs" c="blue">
            {game.white} – {game.black}, {game.date?.slice(0, 4)} ({game.result})
          </Text>
        </UnstyledButton>
      ))}
    </Stack>
  );
}

export default OpeningLearner;
