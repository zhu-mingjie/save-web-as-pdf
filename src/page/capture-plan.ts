// What a capture covers: the whole page, a loaded snapshot, or a Zhihu answer
// with its question header.
import { t, userError } from "../shared/i18n";
import type { CaptureMode } from "../shared/types";
import { defaultCaptureMode, extractZhihuAnswerId } from "./capture-rules";
import type { PagePreparationState } from "./page-state";
import { applyTemporaryStyle } from "./preparation-support";

export interface CapturePlan {
  mode: CaptureMode;
  label: string;
  resourceRoots: ParentNode[];
  scrollTarget: Element | null;
  hiddenBranches: number;
}

function containsAnswerId(element: Element, answerId: string): boolean {
  const exactIdPattern = new RegExp(`(?:^|[^0-9])${answerId}(?:[^0-9]|$)`);
  const candidates = [
    element,
    ...Array.from(
      element.querySelectorAll(
        '[data-zop], [data-za-extra-module], [data-id], [data-answer-id], [itemid], [id], [name], a[href*="/answer/"]'
      )
    )
  ];
  return candidates.some((candidate) =>
    Array.from(candidate.attributes).some((attribute) => exactIdPattern.test(attribute.value))
  );
}

function hideOutsideSelection(state: PagePreparationState, preserved: Element[]): number {
  let hidden = 0;
  const visit = (element: Element): void => {
    const insidePreserved = preserved.some((kept) => kept === element || kept.contains(element));
    if (insidePreserved) return;
    const containsPreserved = preserved.some((kept) => element.contains(kept));
    if (!containsPreserved) {
      if (element instanceof HTMLElement) {
        applyTemporaryStyle(state, element, "display", "none");
        hidden += 1;
      }
      return;
    }
    for (const child of Array.from(element.children)) visit(child);
  };
  for (const child of Array.from(document.body.children)) visit(child);
  return hidden;
}

function hideFixedInterface(state: PagePreparationState, root: ParentNode, preserved: Element[]): number {
  let hidden = 0;
  for (const element of Array.from(root.querySelectorAll<HTMLElement>("*"))) {
    const position = getComputedStyle(element).position;
    if (position !== "fixed" && position !== "sticky") continue;
    if (preserved.some((kept) => element === kept || element.contains(kept))) continue;
    applyTemporaryStyle(state, element, "display", "none");
    hidden += 1;
  }
  return hidden;
}

function findZhihuQuestionSection(answer: Element): Element {
  const candidates = Array.from(document.querySelectorAll(".QuestionHeader")).filter(
    (section) => !section.contains(answer) && Boolean(section.querySelector(".QuestionHeader-title, h1"))
  );
  if (candidates.length !== 1) {
    throw userError(candidates.length === 0 ? "errorZhihuQuestionMissing" : "errorZhihuQuestionMultiple");
  }
  return candidates[0]!;
}

export function createCapturePlan(state: PagePreparationState): CapturePlan {
  const answerId = extractZhihuAnswerId(location.href);
  if (!answerId) {
    const mode = defaultCaptureMode(location.href);
    return {
      mode,
      label: mode === "loaded-snapshot" ? t("captureLoadedSnapshot") : t("captureFullPage"),
      resourceRoots: [document],
      scrollTarget: null,
      hiddenBranches: 0
    };
  }

  const answerItems = Array.from(document.querySelectorAll(".AnswerItem"));
  const matches = answerItems.filter((item) => containsAnswerId(item, answerId));
  if (matches.length !== 1) {
    throw userError(matches.length === 0 ? "errorZhihuAnswerMissing" : "errorZhihuAnswerMultiple");
  }

  const answer = matches[0]!;
  if (answer.querySelector(".RichContent--collapsed")) {
    throw userError("errorZhihuAnswerCollapsed");
  }
  const questionSection = findZhihuQuestionSection(answer);

  let hiddenBranches = hideOutsideSelection(state, [questionSection, answer]);
  hiddenBranches += hideFixedInterface(state, document.body, [questionSection, answer]);
  return {
    mode: "zhihu-answer",
    label: t("captureZhihuQuestionAnswer"),
    resourceRoots: [questionSection, answer],
    scrollTarget: answer,
    hiddenBranches
  };
}
