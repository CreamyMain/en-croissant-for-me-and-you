import {
  Button,
  Group,
  Paper,
  Progress,
  ScrollArea,
  SimpleGrid,
  Stack,
  Table,
  Text,
} from "@mantine/core";
import { IconRefresh, IconZoomCheck } from "@tabler/icons-react";
import equal from "fast-deep-equal";
import { useAtom, useAtomValue } from "jotai";
import { memo, useCallback, useContext, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useStore } from "zustand";
import { commands } from "@/bindings";
import EvalChart from "@/components/common/EvalChart";
import ProgressButton from "@/components/common/ProgressButton";
import { TreeStateContext } from "@/components/common/TreeStateContext";
import { activeTabAtom, currentReportModalOpenAtom } from "@/state/atoms";
import MoveClassIcon, { useMoveClassLabel } from "@/components/common/MoveClassIcon";
import { MOVE_CLASS_INFO, MOVE_CLASSES } from "@/utils/moveClass";
import { getGameStats, getMainLine } from "@/utils/chess";

import ReportModal from "./ReportModal";

function ReportPanel() {
  const { t } = useTranslation();

  const activeTab = useAtomValue(activeTabAtom);

  const store = useContext(TreeStateContext)!;
  const root = useStore(store, (s) => s.root);
  const [reportingMode, setReportingMode] = useAtom(currentReportModalOpenAtom);

  const inProgress = useStore(store, (s) => s.report.inProgress);
  const setInProgress = useStore(store, (s) => s.setReportInProgress);

  const stats = useMemo(() => getGameStats(root), [root]);

  const hasMoves = stats.totalMoves > 0;
  const hasScores = stats.evaluatedMoves > 0;
  const compact = hasScores && !inProgress;
  const action =
    hasScores && stats.evaluatedMoves === stats.totalMoves
      ? t("Board.Analysis.Regenerate")
      : t("Board.Analysis.GenerateReport");
  const hasAnnotations =
    Object.values(stats.whiteClasses).some(Boolean) ||
    Object.values(stats.blackClasses).some(Boolean);

  const handleCancel = useCallback(() => {
    commands.cancelAnalysis(`report_${activeTab}`);
  }, [activeTab]);

  const openReportingMode = useCallback(() => {
    setReportingMode(true);
  }, [setReportingMode]);

  const closeReportingMode = useCallback(() => {
    setReportingMode(false);
  }, [setReportingMode]);

  return (
    <ScrollArea offsetScrollbars>
      <ReportModal
        tab={activeTab!}
        initialFen={root.fen}
        moves={getMainLine(root)}
        reportingMode={reportingMode}
        closeReportingMode={closeReportingMode}
        setInProgress={setInProgress}
      />
      <Stack mb="lg" gap="xs" mr="xs">
        <Group justify="space-between" gap={4}>
          {compact && (
            <Text size="xs" c="dimmed">
              {t("Board.Analysis.Coverage", {
                evaluated: stats.evaluatedMoves,
                total: stats.totalMoves,
              })}
            </Text>
          )}
          <div style={{ width: compact ? "auto" : "100%" }}>
            <ProgressButton
              compact={compact}
              id={`report_${activeTab}`}
              redoable
              disabled={!hasMoves}
              leftIcon={compact ? <IconRefresh size={14} /> : <IconZoomCheck size={14} />}
              onClick={openReportingMode}
              onCancel={handleCancel}
              initInstalled={false}
              labels={{
                action,
                completed: action,
                inProgress: t("Board.Analysis.GeneratingReport"),
              }}
              inProgress={inProgress}
              setInProgress={setInProgress}
            />
          </div>
        </Group>
        {hasScores && (
          <SimpleGrid cols={2} spacing="xs">
            <AccuracyCard side="white" accuracy={stats.whiteAccuracy} cpl={stats.whiteCPL} />
            <AccuracyCard side="black" accuracy={stats.blackAccuracy} cpl={stats.blackCPL} />
          </SimpleGrid>
        )}

        {hasScores || inProgress ? (
          <Paper withBorder p="sm">
            <EvalChart isAnalysing={inProgress} />
          </Paper>
        ) : (
          <Paper withBorder p="lg">
            <Stack align="center" gap="xs" c="dimmed">
              <IconZoomCheck size={32} aria-hidden />
              <Text size="sm" ta="center">
                {t("Board.Analysis.ReportHint")}
              </Text>
            </Stack>
          </Paper>
        )}

        {(hasScores || hasAnnotations) && <GameStats {...stats} />}
      </Stack>
    </ScrollArea>
  );
}

type Stats = ReturnType<typeof getGameStats>;
type Side = "white" | "black";

const GameStats = memo(
  function GameStats({ whiteClasses, blackClasses }: Stats) {
    const { t } = useTranslation();
    const getLabel = useMoveClassLabel();
    const store = useContext(TreeStateContext)!;
    const goToMoveClass = useStore(store, (s) => s.goToMoveClass);

    return (
      <Paper withBorder px="xs" py={4}>
        <Table verticalSpacing={3} horizontalSpacing={4}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t("Board.Analysis.MoveQuality")}</Table.Th>
              <Table.Th ta="center" w="23%">
                {t("Common.WHITE")}
              </Table.Th>
              <Table.Th ta="center" w="23%">
                {t("Common.BLACK")}
              </Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {MOVE_CLASSES.map((moveClass) => {
              const { color } = MOVE_CLASS_INFO[moveClass];
              const label = getLabel(moveClass);
              const active = whiteClasses[moveClass] + blackClasses[moveClass] > 0;
              return (
                <Table.Tr key={moveClass}>
                  <Table.Th scope="row">
                    <Group gap="xs" wrap="nowrap" style={{ opacity: active ? 1 : 0.45 }}>
                      <MoveClassIcon moveClass={moveClass} size={20} />
                      <Text
                        size="sm"
                        c={active ? undefined : "dimmed"}
                        style={{ overflowWrap: "anywhere" }}
                      >
                        {label}
                      </Text>
                    </Group>
                  </Table.Th>
                  {(["white", "black"] as const).map((side) => {
                    const count = (side === "white" ? whiteClasses : blackClasses)[moveClass];
                    const player = side === "white" ? t("Common.WHITE") : t("Common.BLACK");
                    return (
                      <Table.Td key={side} ta="center">
                        {count ? (
                          <Button
                            size="xs"
                            variant="light"
                            fullWidth
                            px={0}
                            c="var(--mantine-color-text)"
                            style={{ backgroundColor: `${color}33` }}
                            aria-label={`${player}, ${label}, ${count}`}
                            onClick={() => goToMoveClass(moveClass, side)}
                          >
                            {count}
                          </Button>
                        ) : (
                          <Text size="sm" c="dimmed" lh="1.875rem">
                            0
                          </Text>
                        )}
                      </Table.Td>
                    );
                  })}
                </Table.Tr>
              );
            })}
          </Table.Tbody>
        </Table>
      </Paper>
    );
  },
  (prev, next) =>
    equal(prev.whiteClasses, next.whiteClasses) && equal(prev.blackClasses, next.blackClasses),
);

function AccuracyCard({ side, cpl, accuracy }: { side: Side; cpl: number; accuracy: number }) {
  const { t } = useTranslation();
  const player = side === "white" ? t("Common.WHITE") : t("Common.BLACK");
  return (
    <Paper withBorder p="xs">
      <Stack gap={4}>
        <Group gap={6}>
          <span
            aria-hidden
            style={{
              background: side,
              border: "1px solid var(--mantine-color-gray-6)",
              width: 12,
              height: 12,
              borderRadius: "50%",
            }}
          />
          <Text size="sm" fw={600}>
            {player}
          </Text>
        </Group>
        {Number.isFinite(accuracy) ? (
          <>
            <Group gap={4} align="baseline">
              <Text size="lg" fw={700} lh={1}>
                {accuracy.toFixed(1)}%
              </Text>
              <Text size="xs" c="dimmed">
                {t("Board.Analysis.Accuracy")}
              </Text>
            </Group>
            <Progress
              size="xs"
              value={accuracy}
              aria-label={`${player} ${t("Board.Analysis.Accuracy")}`}
            />
            <Text size="xs" c="dimmed">
              {cpl.toFixed(1)} ACPL
            </Text>
          </>
        ) : (
          <Text size="sm" c="dimmed">
            {t("Board.Analysis.InsufficientData")}
          </Text>
        )}
      </Stack>
    </Paper>
  );
}
export default ReportPanel;
