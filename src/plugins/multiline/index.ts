import { PluginController } from "../PluginController";
import { Config, configList } from "./config";
import "./multiline.less";
import { CollapseMode, unverticalify, verticalify } from "./verticalify";
import { MathQuillField, MathQuillView } from "#components";
import { DispatchedEvent } from "#globals";
import {
  getController,
  mqKeystroke,
} from "#plugins/intellisense/latex-parsing.tsx";
import { getCursorHead } from "../../mathquill/mq-cursor";
import { MqNodeViaDom } from "../../mathquill/mq-node";

export const R = 1;
export const L = -1;

type Dir = 1 | -1;

function focusmq(mq: MathQuillField | undefined) {
  mq?.focus();
}

function isNextToTripleSpaceLineBreak(mq: MathQuillField, dir: Dir) {
  const cursor = getCursorHead(mq);
  if (!cursor) return false;
  const node1 = cursor.nodeInDirection(dir);
  const node2 = node1?.siblingInDirection(dir);
  const node3 = node2?.siblingInDirection(dir);
  return (
    isManualLineBreak(node1) &&
    isManualLineBreak(node2) &&
    isManualLineBreak(node3)
  );
}

function isManualLineBreak(node: MqNodeViaDom | undefined) {
  return (node?.domNode as HTMLElement | undefined)?.dataset.isManualLineBreak;
}

export default class Multiline extends PluginController<Config> {
  static id = "multiline" as const;
  static enabledByDefault = false;
  static config = configList;

  pendingMultilinifications = new Set<HTMLElement>();

  lastRememberedCursorX: number | undefined = 0;

  mustRevertScrolls: int = 0;
  lastRememberedScroll: number = 0;
  setScrollListener: boolean = false;
  forceScrollTime: int = 0; // Spam protection

  afterConfigChange(): void {
    this.unmultilineExpressions();
    this.multilineExpressions({ type: "tick" });
    document.body.classList.add("multiline-expression-enabled");
  }

  unmultilineExpressions() {
    const mathfields = document.querySelectorAll(
      ".dcg-expressionitem .dcg-mq-root-block"
    );
    for (const f of mathfields) {
      if (!(f instanceof HTMLElement)) continue;
      unverticalify(f);
      delete f.dataset.isVerticalified;
    }
  }

  enqueueVerticalifyOperation(root: HTMLElement) {
    this.pendingMultilinifications.add(root);
  }

  multilineExpressions(e: DispatchedEvent) {
    // get all latex exprs
    let mathfields: NodeListOf<Element>;

    if (e.type === "set-item-latex") {
      mathfields = document.querySelectorAll(
        ".dcg-expressionitem.dcg-selected .dcg-mq-root-block"
      );
    } else {
      mathfields = document.querySelectorAll(
        ".dcg-expressionitem .dcg-mq-root-block"
      );
    }

    for (const f of mathfields) {
      if (!(f instanceof HTMLElement)) continue;

      // don't re-verticalify everything unless editing
      if (
        f.dataset.isVerticalified &&
        e.type !== "set-item-latex" &&
        e.type !== "undo" &&
        e.type !== "redo"
      )
        continue;

      // add to a queue of expressions that need to be verticalified
      this.enqueueVerticalifyOperation(f);

      f.dataset.isVerticalified = "true";
    }
  }

  dequeueAllMultilinifications() {
    for (const f of this.pendingMultilinifications) {
      if (f.closest(".dcg-evaluation")) continue;
      if (!f.closest(".dcg-mq-editable-field")) continue;

      // revert everything to its original state so we have proper width calculations
      unverticalify(f);

      const minWidth =
        ((window.innerWidth * this.settings.widthBeforeMultiline) / 100) *
        (this.cc.isNarrow() ? 3 : 1);

      // settings for where and how to put line breaks
      const domManipHandlers: (() => void)[] = [];
      const commaBreaker = {
        symbol: ",",
        minWidth,
        mode: CollapseMode.Always,
        indent: 0,
      };
      const equalsBreaker = {
        symbol: "=",
        minWidth,
        mode: CollapseMode.Always,
        indent: 20,
      };
      const arithmeticBreakers = ["+", "−", "·"].map((s) => ({
        symbol: s,
        minWidth,
        mode: CollapseMode.AtMaxWidth,
        indent: 20,
      }));

      const mathfield = (
        f?.parentElement as unknown as {
          _mqMathFieldInstance: MathQuillField;
        }
      )?._mqMathFieldInstance;

      // add line breaks
      verticalify(
        f,
        {
          enclosingBracketType: undefined,
          containerType: "root",
          domManipHandlers,
        },
        {
          collapse: {
            functionCall: { symbols: [commaBreaker] },
            functionDef: { symbols: [] },
            all: { symbols: [...arithmeticBreakers] },
            root: { symbols: [equalsBreaker, commaBreaker] },
            other: { symbols: [] },
            list: {
              symbols: [{ ...commaBreaker, mode: CollapseMode.AtMaxWidth }],
            },
            piecewise: { symbols: [commaBreaker] },
          },
          skipWidth: minWidth,
          minPriority: 0,
          maxPriority: 1,
          spacesToNewlines: this.settings.spacesToNewlines,
          determineLineBreaksAutomatically:
            this.settings.determineLineBreaksAutomatically &&
            (this.settings.disableAutomaticLineBreaksForHandAlignedExpressions
              ? !(mathfield?.latex?.() ?? "").includes("\\ \\ \\ ")
              : true),
        }
      );

      // perform all dom writing (to prevent getBoundingClientRect-related slowdowns)
      for (const h of domManipHandlers) h();
    }

    // clear multilinification cache
    this.pendingMultilinifications = new Set();
  }

  keydownHandler = (e: KeyboardEvent) => {
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      this.findCursorX();
    }
  };

  scrollHandler = (e: Event) => {
    if (e.target?.scrollTop == this.lastRememberedScroll) return;
    if (!this.mustRevertScrolls && (Date.now() > this.forceScrollTime + 100)) return;

    if (this.mustRevertScrolls > 0) this.mustRevertScrolls--;

    e.target?.scroll(0, this.lastRememberedScroll);
  };

  onMQKeystroke(key: string, _: KeyboardEvent): undefined | "cancel" {
    const mq = this.calc.focusedMathQuill?.mq;

    // Revert scroll to top to avoid weird jumps in long multiline expressions
    const scrollBox = window.document.querySelector(".dcg-exppanel");
    if (scrollBox) {
      const cursorRect = window.document.querySelector(".dcg-mq-cursor")?.getBoundingClientRect();

      if (cursorRect) {
        // Revert scroll if the cursor is currently visible (so it doesn't jump to the top of the expression)
        this.mustRevertScrolls = (
          cursorRect.top >= scrollBox.getBoundingClientRect().top &&
          cursorRect.bottom <= (window.innerHeight || window.document.documentElement.clientHeight)
        ) ? 1 : 0;
        if (this.mustRevertScrolls <= 1 && (Date.now() > this.forceScrollTime + 100))
          this.lastRememberedScroll = scrollBox?.scrollTop;
        this.forceScrollTime = window.Date.now();
      }

      if (!this.setScrollListener) {
        scrollBox.addEventListener("scroll", this.scrollHandler);
        this.setScrollListener = true;
      }
    }

    // hide-errors.replacements has a special case to ensure the hide-errors
    // Shift-Enter handler is suppressed if DSM.multiline.settings.spacesToNewlines.
    if (key === "Shift-Enter" && this.settings.spacesToNewlines) {
      if (mq) {
        mq.typedText("   ");
      }

      return "cancel";
    }

    if (mq && key.endsWith("Backspace") && this.settings.spacesToNewlines) {
      if (isNextToTripleSpaceLineBreak(mq, L)) {
        mq.keystroke("Backspace");
        mq.keystroke("Backspace");
        mq.keystroke("Backspace");
        return "cancel";
      }
    }

    if (mq && key.endsWith("Del") && this.settings.spacesToNewlines) {
      if (isNextToTripleSpaceLineBreak(mq, R)) {
        mq.keystroke("Del");
        mq.keystroke("Del");
        mq.keystroke("Del");
        return "cancel";
      }
    }

    // handle arrow nav with spaces2newlines
    if (
      mq &&
      (key.endsWith("Left") || key.endsWith("Right")) &&
      this.settings.spacesToNewlines
    ) {
      const right = key.endsWith("Right");
      const shift = key.includes("Shift");

      const arrowDir = (shift ? "Shift-" : "") + (right ? "Right" : "Left");
      const dir = right ? R : L;

      // check for three consecutive spaces
      if (isNextToTripleSpaceLineBreak(mq, dir)) {
        mq.keystroke(arrowDir);
        mq.keystroke(arrowDir);
        mq.keystroke(arrowDir);
        return "cancel";
      }
    }

    if (key === "Shift-Up" || key === "Shift-Down") {
      this.doMultilineVerticalNav(key);
      return "cancel";
    }
  }

  findCursorX() {
    const container = this.calc.focusedMathQuill?.mq.el();
    if (!container) {
      this.lastRememberedCursorX = undefined;
      return;
    }
    const cursor = container.querySelector(".dcg-mq-cursor");
    if (cursor) {
      this.lastRememberedCursorX = cursor.getBoundingClientRect().left;
      return;
    }
    const selection = container.querySelector(".dcg-mq-selection");
    this.lastRememberedCursorX = selection?.getBoundingClientRect()?.left;
  }

  mousedownHandler = (e: MouseEvent) => {
    // get the mathquill cursor position x
    setTimeout(() => {
      this.findCursorX();
    });

    // Get rid of snap when clicking on bottom of multiline expression
    const scrollBox = window.document.querySelector(".dcg-exppanel");
    const targetRect = e.target?.closest(".dcg-mq-root-block")?.getBoundingClientRect();

    if (!scrollBox) return;
    if (!targetRect) return;

    this.lastRememberedScroll = scrollBox?.scrollTop;
    this.mustRevertScrolls += targetRect.top + 30 < scrollBox.getBoundingClientRect().top ? 1 : 0;

    // Set event listener if unset
    if (!this.setScrollListener) {
      scrollBox.addEventListener("scroll", this.scrollHandler);
      this.setScrollListener = true;
    }
  };

  dispatcherID: string | undefined;

  afterEnable() {
    document.addEventListener("keydown", this.keydownHandler);
    document.addEventListener("mousedown", this.mousedownHandler, true); // use capture to get the event BEFORE desmos snap scrolls

    this.dsm.overrideKeystroke?.setMQKeystrokeListener(
      "multiline",
      this.onMQKeystroke.bind(this)
    );

    this.afterConfigChange();
    this.dequeueAllMultilinifications();

    this.dispatcherID = this.cc.dispatcher.register((e) => {
      if (
        e.type === "set-item-latex" ||
        e.type === "undo" ||
        e.type === "redo" ||
        e.type === "tick" ||
        e.type === "tick-ticker"
      ) {
        this.multilineExpressions(e);
      }

      if (e.type === "ui/container-resized") {
        this.afterConfigChange();
      }

      this.dequeueAllMultilinifications();
    });
  }

  handleDispatchedAction(evt: DispatchedEvent) {
    if (evt.type === "on-special-key-pressed") {
      if (evt.key === "Up" || evt.key === "Down") {
        if (!this.doMultilineVerticalNav(evt.key))
          return "abort-later-handlers";
      }
    }
  }

  afterDisable() {
    document.removeEventListener("keydown", this.keydownHandler);
    document.removeEventListener("mousedown", this.mousedownHandler, true);
    if (this.setScrollListener) document.removeEventListener("scroll", this.scrollHandler);
    this.setScrollListener = false;

    this.unmultilineExpressions();
    document.body.classList.remove("multiline-expression-enabled");

    if (this.dispatcherID) this.cc.dispatcher.unregister(this.dispatcherID);
  }

  // navigates up/down through a multiline expression
  // returns false or undefined if successful
  // returns true if at the start/end of a multiline expression
  doMultilineVerticalNav(key: "Up" | "Down" | "Shift-Up" | "Shift-Down") {
    const up = key === "Up" || key === "Shift-Up";
    const select = key.startsWith("Shift");

    const focusedmq = MathQuillView.getFocusedMathquill();

    let i = 0;
    let linesPassed = 0;
    let expressionEnd = false; // At the start or end of an expression

    const arrowdir = (select ? "Shift-" : "") + (up ? "Left" : "Right");
    const oppositeArrowdir =
      (select ? "Shift-" : "") + (!up ? "Left" : "Right");

    // focus the mq element that was focused before hitting up/down
    focusmq(focusedmq);

    let nextFromBefore: Element | undefined | null;

    // no need to do anything if there's no focused mathquill input
    // return true to make sure it does normal behavior
    if (!focusedmq) return true;

    // get the original cursor horizontal position
    // so we can snap to it later
    const cursor = document.querySelector(".dcg-mq-cursor");
    this.findCursorX();
    const originalCursorX =
      this.lastRememberedCursorX ?? cursor?.getBoundingClientRect().left ?? 0;
    const cursorPositions: number[] = [];

    const ctrlr = getController(focusedmq);
    let cleanup;
    if (ctrlr) {
      const domfragProto = Object.getPrototypeOf(ctrlr.cursor.domFrag());

      // prevent the cursor from updating html elements
      // by monkey patching the domfrag prototype
      const { insAtDirEnd, insDirOf, removeClass, addClass } = domfragProto;
      domfragProto.insAtDirEnd = function () {
        return this;
      };
      domfragProto.insDirOf = function () {
        return this;
      };
      domfragProto.removeClass = function () {
        return this;
      };
      domfragProto.addClass = function () {
        return this;
      };

      // return the domfrag prototype to normal
      cleanup = () => {
        domfragProto.insAtDirEnd = insAtDirEnd;
        domfragProto.removeClass = removeClass;
        domfragProto.addClass = addClass;
        domfragProto.insDirOf = insDirOf;
        if (select) {
          mqKeystroke(focusedmq, oppositeArrowdir);
          mqKeystroke(focusedmq, arrowdir);
        }
      };
    } else {
      // new MQ: no monkey patching?
      cleanup = () => {};
    }

    // ended with break statements
    while (true) {
      // get cursor and adjacent element so we can figure out
      // if it's a line break
      const cursor = getCursorHead(focusedmq);
      let next = cursor?.nodeInDirection(up ? L : R)?.domNode;

      // are we getting the right side or the left side
      // of the element? (e.g. the bounding client rect "left" or "right" property)
      let isNextRight = up;

      // go to next element
      mqKeystroke(focusedmq, arrowdir);

      // if we can't directly get the next element (e.g. end of a parenthesis block),
      // shift the cursor so that we can get access to it from the "other side"
      if (!next) {
        next = cursor?.nodeInDirection(up ? R : L)?.domNode;
        isNextRight = !isNextRight;
      }

      // if the next elem is the same as the one from before, we've reached a dead end
      // we only need to switch to next/prev expr if we haven't passed a line yet
      // because if we've already passed a line, we're just using it for searching for
      // an optimal x-position
      if (next === nextFromBefore && linesPassed === 0) {
        cleanup();
        return true;
      }

      // now that we're on the next line, keep track of element bounding rects
      // we'll need them later to find the best place to put the cursor
      if (linesPassed === 1) {
        cursorPositions.push(
          isNextRight
            ? (next?.getBoundingClientRect().right ?? 0)
            : (next?.getBoundingClientRect().left ?? 0)
        );
      }

      // if the next/prev element is a line break or if it hasn't changed,
      // then we've reached the next line
      if (
        (next instanceof HTMLElement &&
          // is the element a line break?
          next.dataset.isAutoLineBreak !== undefined) ||
        next === nextFromBefore
      ) {
        expressionEnd = next === nextFromBefore;
        mqKeystroke(focusedmq, arrowdir);
        if (linesPassed === 1) break;
        linesPassed++;
      }
      i++;
      nextFromBefore = next;

      // failsafe to prevent any infinite loop bugs
      if (i > 5000) {
        cleanup();
        return true;
      }
    }

    // find the place along the next line that best aligns with the cursor on the x-axis
    let lowestDiff = Infinity;
    let bestIndex = 0;
    cursorPositions.reverse();
    for (let i = 0; i < cursorPositions.length; i++) {
      const diff = Math.abs(cursorPositions[i] - originalCursorX);
      if (diff < lowestDiff) {
        lowestDiff = diff;
        bestIndex = i;
      }
    }

    // figure out how much we'll have to reverse to get there
    const loopCount = Math.max(
      0,
      Math.min(bestIndex + 1, cursorPositions.length - 1)
    );

    // go back to the optimal x-position
    for (let i = 0; i < loopCount - (expressionEnd ? 3 : 0); i++) {
      mqKeystroke(focusedmq, oppositeArrowdir);
    }

    // fix the domfrag prototype so the last keystroke will render the cursor
    cleanup();

    // go to final position and rerender cursor
    mqKeystroke(focusedmq, oppositeArrowdir);
  }
}
