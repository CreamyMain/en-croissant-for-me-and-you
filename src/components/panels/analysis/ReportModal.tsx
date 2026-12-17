import {
  Alert,
  Button,
  Checkbox,
  Group,
  Modal,
  NumberInput,
  Select,
  Stack,
  Text,
} from "@mantine/core";
import { useForm } from "@mantine/form";
import { notifications } from "@mantine/notifications";
import { IconEngine } from "@tabler/icons-react";
import { useNavigate } from "@tanstack/react-router";
import { useAtom, useAtomValue } from "jotai";
import { atomWithStorage } from "jotai/utils";
import { memo, useContext, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useStore } from "zustand";
import { commands, type GoMode } from "@/bindings";
import { TreeStateContext } from "@/components/common/TreeStateContext";
import { enginesAtom, referenceDbAtom } from "@/state/atoms";
import type { LocalEngine } from "@/utils/engines";
import { treeIteratorMainLine } from "@/utils/treeReducer";

// How many moves at the start of the main line reach named opening positions.
// Those moves are labelled Book in the report.
async function countBookPlies(root: Parameters<typeof treeIteratorMainLine>[0]) {
  let plies = 0;
  for (const { node } of treeIteratorMainLine(root)) {
    if (!node.move) continue;
    const opening = await commands.getOpeningFromFen(node.fen);
    if (opening.status !== "ok") break;
    plies++;
  }
  return plies;
}

const reportSettingsAtom = atomWithStorage("report-settings", {
  novelty: true,
  reversed: true,
  variations: true,
  goMode: { t: "Time", c: 500 } as Exclude<GoMode, { t: "Infinite" }>,
  engine: "",
});

function ReportModal({
  tab,
  initialFen,
  moves,
  reportingMode,
  closeReportingMode,
  setInProgress,
}: {
  tab: string;
  initialFen: string;
  moves: string[];
  reportingMode: boolean;
  closeReportingMode: () => void;
  setInProgress: (value: boolean) => void;
}) {
  const { t } = useTranslation();

  const referenceDb = useAtomValue(referenceDbAtom);
  const engines = useAtomValue(enginesAtom);
  const localEngines = useMemo(
    () => (engines ?? []).filter((e): e is LocalEngine => e.type === "local"),
    [engines],
  );
  const navigate = useNavigate();
  const store = useContext(TreeStateContext)!;
  const addAnalysis = useStore(store, (s) => s.addAnalysis);

  const [reportSettings, setReportSettings] = useAtom(reportSettingsAtom);

  const form = useForm({
    initialValues: reportSettings,
    validate: {
      engine: (value) => {
        if (!value) return t("Board.Analysis.EngineRequired");
      },
      novelty: (value) => {
        if (value && !referenceDb) return t("Board.Analysis.RefDBRequired");
      },
    },
  });

  useEffect(() => {
    const engine =
      localEngines.length === 0
        ? ""
        : !reportSettings.engine || !localEngines.some((l) => l.id === reportSettings.engine)
          ? localEngines[0].id
          : reportSettings.engine;

    form.setValues({ ...reportSettings, engine });
  }, [localEngines, reportSettings]);

  function analyze() {
    setReportSettings(form.values);
    setInProgress(true);
    closeReportingMode();
    const engine = localEngines.find((e) => e.id === form.values.engine);
    const bookPlies = countBookPlies(store.getState().root);
    const engineSettings = (engine?.settings ?? []).map((s) => ({
      ...s,
      value: s.value?.toString() ?? "",
    }));

    commands
      .analyzeGame(
        `report_${tab}`,
        engine?.path ?? "",
        form.values.goMode,
        {
          annotateNovelties: form.values.novelty,
          fen: initialFen,
          referenceDb,
          reversed: form.values.reversed,
          moves,
        },
        engineSettings,
      )
      .then(async (analysis) => {
        if (analysis.status === "ok") {
          addAnalysis(analysis.data, {
            showVariations: form.values.variations,
            bookPlies: await bookPlies.catch(() => 0),
          });
        } else if (analysis.error !== "Analysis cancelled") {
          notifications.show({
            title: t("Board.Analysis.ReportFailed"),
            message: analysis.error,
            color: "red",
          });
        }
      })
      .finally(() => setInProgress(false));
  }

  return (
    <Modal
      opened={reportingMode}
      onClose={closeReportingMode}
      title={t("Board.Analysis.GenerateReport")}
    >
      {localEngines.length === 0 ? (
        <Stack>
          <Alert
            color="yellow"
            icon={<IconEngine size={18} />}
            title={t("Board.Analysis.NoEngine")}
          >
            <Text size="sm">{t("Board.Analysis.NoEngine.Desc")}</Text>
          </Alert>
          <Group justify="right">
            <Button
              onClick={() => {
                closeReportingMode();
                void navigate({ to: "/engines" });
              }}
            >
              {t("Board.Analysis.NoEngine.Install")}
            </Button>
          </Group>
        </Stack>
      ) : (
        <form onSubmit={form.onSubmit(() => analyze())}>
          <Stack>
            <Select
              allowDeselect={false}
              withAsterisk
              label={t("Common.Engine")}
              placeholder="Pick one"
              data={
                localEngines.map((engine) => {
                  return {
                    value: engine.id,
                    label: engine.name,
                  };
                }) ?? []
              }
              {...form.getInputProps("engine")}
            />
            <Group wrap="nowrap">
              <Select
                allowDeselect={false}
                comboboxProps={{
                  position: "bottom",
                  middlewares: { flip: false, shift: false },
                }}
                data={[
                  { label: t("GoMode.Depth"), value: "Depth" },
                  { label: t("Board.Analysis.Time"), value: "Time" },
                  { label: t("GoMode.Nodes"), value: "Nodes" },
                ]}
                value={form.values.goMode.t}
                onChange={(v) => {
                  if (v === form.values.goMode.t) return;
                  switch (v) {
                    case "Depth":
                      form.setFieldValue("goMode", { t: "Depth", c: 20 });
                      break;
                    case "Time":
                      form.setFieldValue("goMode", { t: "Time", c: 500 });
                      break;
                    case "Nodes":
                      form.setFieldValue("goMode", { t: "Nodes", c: 1000000 });
                      break;
                  }
                }}
              />
              <NumberInput
                min={1}
                value={form.values.goMode.c as number}
                onChange={(v) =>
                  form.setFieldValue("goMode", {
                    ...(form.values.goMode as any),
                    c: (v || 1) as number,
                  })
                }
              />
            </Group>

            <Checkbox
              label={t("Board.Analysis.Reversed")}
              description={t("Board.Analysis.Reversed.Desc")}
              {...form.getInputProps("reversed", { type: "checkbox" })}
            />

            <Checkbox
              label={t("Board.Analysis.AnnotateNovelties")}
              description={t("Board.Analysis.AnnotateNovelties.Desc")}
              {...form.getInputProps("novelty", { type: "checkbox" })}
            />

            <Checkbox
              label={t("Board.Analysis.ShowVariations")}
              description={t("Board.Analysis.ShowVariations.Desc")}
              {...form.getInputProps("variations", { type: "checkbox" })}
            />

            <Group justify="right">
              <Button type="submit">{t("Board.Analysis.Analyze")}</Button>
            </Group>
          </Stack>
        </form>
      )}
    </Modal>
  );
}

export default memo(ReportModal);
