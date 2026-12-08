import { describe, expect, it } from "vitest";
import { pathForJudgeSelection, selectionFromJudgePath, type JudgeSelection } from "../src/components/judge/judgeRoutes";

const base = "/org/o1/notebook/n1";
describe("Judge navigation", () => {
  it.each<JudgeSelection>([
    { kind: "home-rubrics" }, { kind: "home-grades" },
    { kind: "rubric", id: "r1" }, { kind: "grade", id: "g1" },
  ])("round trips $kind", (selection) => {
    expect(selectionFromJudgePath(pathForJudgeSelection(base, selection), base)).toEqual(selection);
  });
  it.each(["rubric", "rubric/"])("recognizes the %s overview", (path) => {
    expect(selectionFromJudgePath(`${base}/judge/${path}`, base)).toEqual({ kind: "home-rubrics" });
  });
  it.each(["grade", "grade/"])("recognizes the %s overview", (path) => {
    expect(selectionFromJudgePath(`${base}/judge/${path}`, base)).toEqual({ kind: "home-grades" });
  });
});
