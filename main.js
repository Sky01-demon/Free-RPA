"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __esm = (fn, res) => function __init() {
  return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
};
var __commonJS = (cb, mod) => function __require() {
  return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
};
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// node_modules/node-cron/dist/_shared.cjs
var require_shared = __commonJS({
  "node_modules/node-cron/dist/_shared.cjs"(exports2) {
    "use strict";
    var events = require("events");
    var node_crypto = require("node:crypto");
    function createID() {
      return node_crypto.randomUUID();
    }
    var levelColors = {
      INFO: "\x1B[36m",
      WARN: "\x1B[33m",
      ERROR: "\x1B[31m",
      DEBUG: "\x1B[35m"
    };
    var GREEN = "\x1B[32m";
    var RESET = "\x1B[0m";
    function log(level, message, extra) {
      const timestamp = (/* @__PURE__ */ new Date()).toISOString();
      const color = levelColors[level];
      const prefix = `[${timestamp}] [PID: ${process.pid}] ${GREEN}[NODE-CRON]${GREEN} ${color}[${level}]${RESET}`;
      const output = `${prefix} ${message}`;
      switch (level) {
        case "ERROR":
          console.error(output, extra ?? "");
          break;
        case "DEBUG":
          console.debug(output, extra ?? "");
          break;
        case "WARN":
          console.warn(output);
          break;
        case "INFO":
        default:
          console.info(output);
          break;
      }
    }
    var defaultLogger = {
      info(message) {
        log("INFO", message);
      },
      warn(message) {
        log("WARN", message);
      },
      error(message, err) {
        if (message instanceof Error) {
          log("ERROR", message.message, message);
        } else {
          log("ERROR", message, err);
        }
      },
      debug(message, err) {
        if (message instanceof Error) {
          log("DEBUG", message.message, message);
        } else {
          log("DEBUG", message, err);
        }
      }
    };
    var noopLogger = {
      info() {
      },
      warn() {
      },
      error() {
      },
      debug() {
      }
    };
    var activeLogger = defaultLogger;
    function setLogger(logger2) {
      activeLogger = logger2 ?? defaultLogger;
    }
    var logger = {
      info: (message) => activeLogger.info(message),
      warn: (message) => activeLogger.warn(message),
      error: (message, err) => activeLogger.error(message, err),
      debug: (message, err) => activeLogger.debug(message, err)
    };
    var TrackedPromise = class {
      promise;
      error;
      state;
      value;
      constructor(executor) {
        this.state = "pending";
        this.promise = new Promise((resolve6, reject) => {
          executor((value) => {
            this.state = "fulfilled";
            this.value = value;
            resolve6(value);
          }, (error) => {
            this.state = "rejected";
            this.error = error;
            reject(error);
          });
        });
      }
      getPromise() {
        return this.promise;
      }
      getState() {
        return this.state;
      }
      isPending() {
        return this.state === "pending";
      }
      isFulfilled() {
        return this.state === "fulfilled";
      }
      isRejected() {
        return this.state === "rejected";
      }
      getValue() {
        return this.value;
      }
      getError() {
        return this.error;
      }
      then(onfulfilled, onrejected) {
        return this.promise.then(onfulfilled, onrejected);
      }
      catch(onrejected) {
        return this.promise.catch(onrejected);
      }
      finally(onfinally) {
        return this.promise.finally(onfinally);
      }
    };
    function planBeat(expected, now, toleranceMs, getNextMatch) {
      const missed = [];
      let slot = expected;
      while (true) {
        const nowMs = now.getTime();
        const slotMs = slot.getTime();
        if (nowMs < slotMs) {
          return { missed, next: slot };
        }
        const next = getNextMatch(slot);
        if (next.getTime() <= slotMs) {
          return { missed, next: getNextMatch(now) };
        }
        const gap = next.getTime() - slotMs;
        const lateBy = nowMs - slotMs;
        if (lateBy <= toleranceMs && lateBy < gap) {
          return { missed, run: slot, next };
        }
        missed.push(slot);
        slot = next;
      }
    }
    var DEFAULT_MISSED_EXECUTION_TOLERANCE = 1e3;
    function emptyOnFn() {
    }
    function emptySkipFn() {
    }
    function emptyHookFn() {
      return true;
    }
    var DEFAULT_COORDINATOR_TTL = 3e4;
    var Runner = class {
      timeMatcher;
      onMatch;
      noOverlap;
      maxExecutions;
      maxRandomDelay;
      missedExecutionTolerance;
      runCount;
      running;
      heartBeatTimeout;
      jitterTimeout;
      logger;
      onMissedExecution;
      onOverlap;
      onError;
      beforeRun;
      onFinished;
      onMaxExecutions;
      runCoordinator;
      coordinatorKeyPrefix;
      coordinatorTtl;
      onSkipped;
      unref;
      constructor(timeMatcher, onMatch, options) {
        this.timeMatcher = timeMatcher;
        this.onMatch = onMatch;
        this.noOverlap = options == void 0 || options.noOverlap === void 0 ? false : options.noOverlap;
        this.maxExecutions = options?.maxExecutions;
        this.maxRandomDelay = options?.maxRandomDelay || 0;
        this.missedExecutionTolerance = options?.missedExecutionTolerance ?? DEFAULT_MISSED_EXECUTION_TOLERANCE;
        this.logger = options?.logger || logger;
        this.onMissedExecution = options?.onMissedExecution || emptyOnFn;
        this.onOverlap = options?.onOverlap || emptyOnFn;
        this.onError = options?.onError || ((date, error) => this.logger.error("Task failed with error!", error));
        this.onFinished = options?.onFinished || emptyHookFn;
        this.beforeRun = options?.beforeRun || emptyHookFn;
        this.onMaxExecutions = options?.onMaxExecutions || emptyOnFn;
        this.runCoordinator = options?.runCoordinator;
        this.coordinatorKeyPrefix = options?.coordinatorKeyPrefix || "";
        this.coordinatorTtl = options?.coordinatorTtl ?? DEFAULT_COORDINATOR_TTL;
        this.onSkipped = options?.onSkipped || emptySkipFn;
        this.unref = options?.unref ?? false;
        this.runCount = 0;
        this.running = false;
      }
      onErrorFallback = (date, error) => {
        this.logger.error("Task failed with error!", error);
      };
      async runCoordinated(slot, run) {
        if (!this.runCoordinator) {
          await run();
          return;
        }
        const key = `${this.coordinatorKeyPrefix}:${slot.toISOString()}`;
        let allowed;
        try {
          allowed = await this.runCoordinator.shouldRun(key, this.coordinatorTtl);
        } catch (err) {
          this.logger.error("Run coordinator failed; skipping execution (fail-closed)", err);
          this.emitSkipped(slot, "coordinator-error");
          return;
        }
        if (!allowed) {
          this.emitSkipped(slot, "not-elected");
          return;
        }
        try {
          await run();
        } finally {
          try {
            await this.runCoordinator.onComplete?.(key);
          } catch (err) {
            this.logger.error("Run coordinator onComplete failed", err);
          }
        }
      }
      emitSkipped(slot, reason) {
        Promise.resolve(this.onSkipped(slot, reason)).catch((err) => this.onErrorFallback(slot, err));
      }
      start() {
        this.running = true;
        let lastExecution;
        let expectedNextExecution = this.timeMatcher.getNextMatch(nowWithoutMs());
        const armHeartBeat = () => {
          if (this.running) {
            clearTimeout(this.heartBeatTimeout);
            this.heartBeatTimeout = setTimeout(heartBeat, getDelay(expectedNextExecution));
            if (this.unref)
              this.heartBeatTimeout.unref();
          }
        };
        const runTask = async (date) => {
          const execution = {
            id: createID(),
            reason: "scheduled"
          };
          let shouldExecute;
          try {
            shouldExecute = await this.beforeRun(date, execution);
          } catch (error) {
            this.onError(date, error, execution);
            return;
          }
          if (!shouldExecute)
            return;
          const execute = async () => {
            try {
              this.runCount++;
              execution.startedAt = /* @__PURE__ */ new Date();
              const result = await this.onMatch(date, execution);
              execution.finishedAt = /* @__PURE__ */ new Date();
              execution.result = result;
            } catch (error) {
              execution.finishedAt = /* @__PURE__ */ new Date();
              execution.error = error;
              try {
                this.onError(date, error, execution);
              } catch (hookError) {
                this.onErrorFallback(date, hookError);
              }
              return;
            }
            try {
              await this.onFinished(date, execution);
            } catch (hookError) {
              this.onErrorFallback(date, hookError);
            }
            if (this.maxExecutions && this.runCount >= this.maxExecutions) {
              this.onMaxExecutions(date);
              this.stop();
            }
          };
          const randomDelay = Math.floor(Math.random() * this.maxRandomDelay);
          if (randomDelay > 0) {
            await new Promise((resolve6) => {
              this.jitterTimeout = setTimeout(() => {
                execute().then(() => resolve6(), () => resolve6());
              }, randomDelay);
              if (this.unref)
                this.jitterTimeout.unref();
            });
          } else {
            await execute();
          }
        };
        const heartBeat = async () => {
          const currentDate = nowWithoutMs();
          const plan = planBeat(expectedNextExecution, currentDate, this.missedExecutionTolerance, (date) => this.timeMatcher.getNextMatch(date));
          expectedNextExecution = plan.next;
          for (const missedSlot of plan.missed) {
            runAsync(this.onMissedExecution, missedSlot, this.onErrorFallback);
          }
          if (plan.run) {
            if (lastExecution && lastExecution.getState() === "pending") {
              runAsync(this.onOverlap, plan.run, this.onErrorFallback);
              if (this.noOverlap) {
                this.logger.warn("task still running, new execution blocked by overlap prevention!");
                armHeartBeat();
                return;
              }
            }
            const slot = plan.run;
            lastExecution = new TrackedPromise(async (resolve6, reject) => {
              try {
                await this.runCoordinated(slot, () => runTask(slot));
                resolve6(true);
              } catch (err) {
                reject(err);
              }
            });
            lastExecution.catch(() => {
            });
          }
          armHeartBeat();
        };
        armHeartBeat();
      }
      nextRun() {
        return this.timeMatcher.getNextMatch(/* @__PURE__ */ new Date());
      }
      stop() {
        this.running = false;
        if (this.heartBeatTimeout) {
          clearTimeout(this.heartBeatTimeout);
          this.heartBeatTimeout = void 0;
        }
        if (this.jitterTimeout) {
          clearTimeout(this.jitterTimeout);
          this.jitterTimeout = void 0;
        }
      }
      isStarted() {
        return !!this.heartBeatTimeout && this.running;
      }
      isStopped() {
        return !this.isStarted();
      }
      setUnref(value) {
        this.unref = value;
        if (this.heartBeatTimeout) {
          if (value)
            this.heartBeatTimeout.unref();
          else
            this.heartBeatTimeout.ref();
        }
        if (this.jitterTimeout) {
          if (value)
            this.jitterTimeout.unref();
          else
            this.jitterTimeout.ref();
        }
      }
      async execute(executionId) {
        const date = /* @__PURE__ */ new Date();
        const execution = {
          id: executionId ?? createID(),
          reason: "invoked"
        };
        try {
          const shouldExecute = await this.beforeRun(date, execution);
          if (!shouldExecute)
            return;
          execution.startedAt = /* @__PURE__ */ new Date();
          const result = await this.onMatch(date, execution);
          execution.finishedAt = /* @__PURE__ */ new Date();
          execution.result = result;
        } catch (error) {
          execution.finishedAt = /* @__PURE__ */ new Date();
          execution.error = error;
          this.onError(date, error, execution);
          return;
        }
        try {
          await this.onFinished(date, execution);
        } catch (hookError) {
          this.onErrorFallback(date, hookError);
        }
      }
    };
    async function runAsync(fn, date, onError) {
      try {
        await fn(date);
      } catch (error) {
        onError(date, error);
      }
    }
    function getDelay(nextRun) {
      const maxDelay = 864e5;
      const now = /* @__PURE__ */ new Date();
      const delay = nextRun.getTime() - now.getTime();
      if (delay > maxDelay) {
        return maxDelay;
      }
      return Math.max(0, delay);
    }
    function nowWithoutMs() {
      const date = /* @__PURE__ */ new Date();
      date.setMilliseconds(0);
      return date;
    }
    var monthNamesConversion = /* @__PURE__ */ (() => {
      const months = [
        "january",
        "february",
        "march",
        "april",
        "may",
        "june",
        "july",
        "august",
        "september",
        "october",
        "november",
        "december"
      ];
      const shortMonths = [
        "jan",
        "feb",
        "mar",
        "apr",
        "may",
        "jun",
        "jul",
        "aug",
        "sep",
        "oct",
        "nov",
        "dec"
      ];
      function convertMonthName(expression, items) {
        for (let i = 0; i < items.length; i++) {
          expression = expression.replace(new RegExp(items[i], "gi"), i + 1);
        }
        return expression;
      }
      function interpret(monthExpression) {
        monthExpression = convertMonthName(monthExpression, months);
        monthExpression = convertMonthName(monthExpression, shortMonths);
        return monthExpression;
      }
      return interpret;
    })();
    var weekDayNamesConversion = /* @__PURE__ */ (() => {
      const weekDays = [
        "sunday",
        "monday",
        "tuesday",
        "wednesday",
        "thursday",
        "friday",
        "saturday"
      ];
      const shortWeekDays = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
      function convertWeekDayName(expression, items) {
        for (let i = 0; i < items.length; i++) {
          expression = expression.replace(new RegExp(items[i], "gi"), i);
        }
        return expression;
      }
      function convertWeekDays(expression) {
        expression = convertWeekDayName(expression, weekDays);
        return convertWeekDayName(expression, shortWeekDays);
      }
      return convertWeekDays;
    })();
    var convertAsterisksToRanges = /* @__PURE__ */ (() => {
      function convertAsterisk(expression, replecement) {
        return expression.split(",").map((token) => token.indexOf("*") !== -1 ? token.replace("*", replecement) : token).join(",");
      }
      function convertAsterisksToRanges2(expressions) {
        expressions[0] = convertAsterisk(expressions[0], "0-59");
        expressions[1] = convertAsterisk(expressions[1], "0-59");
        expressions[2] = convertAsterisk(expressions[2], "0-23");
        expressions[3] = convertAsterisk(expressions[3], "1-31");
        expressions[4] = convertAsterisk(expressions[4], "1-12");
        expressions[5] = convertAsterisk(expressions[5], "0-6");
        return expressions;
      }
      return convertAsterisksToRanges2;
    })();
    var convertRanges = /* @__PURE__ */ (() => {
      const rangeRegEx = /^(\d+)-(\d+)(?:\/(\d+))?$/;
      const FIELD_BOUNDS = [
        { min: 0, max: 59 },
        { min: 0, max: 59 },
        { min: 0, max: 23 },
        { min: 1, max: 31 },
        { min: 1, max: 12 },
        { min: 0, max: 6 }
      ];
      function expandRange(initTxt, endTxt, stepTxt, bounds) {
        const step = parseInt(stepTxt, 10);
        if (!(step >= 1))
          return `${initTxt}-${endTxt}/${stepTxt}`;
        const first = parseInt(initTxt, 10);
        const last = parseInt(endTxt, 10);
        const numbers = [];
        if (first <= last) {
          for (let i = first; i <= last; i += step) {
            numbers.push(i);
          }
          return numbers.join();
        }
        const { min, max } = bounds;
        const size = max - min + 1;
        const span = ((last - first) % size + size) % size;
        for (let offset = 0; offset <= span; offset += step) {
          let value = first + offset;
          if (value > max)
            value -= size;
          numbers.push(value);
        }
        return numbers.join();
      }
      function convertRange(expression, bounds) {
        return expression.split(",").map((token) => {
          const match = rangeRegEx.exec(token.trim());
          return match ? expandRange(match[1], match[2], match[3] || "1", bounds) : token;
        }).join();
      }
      function convertAllRanges(expressions) {
        for (let i = 0; i < expressions.length; i++) {
          expressions[i] = convertRange(expressions[i], FIELD_BOUNDS[i]);
        }
        return expressions;
      }
      return convertAllRanges;
    })();
    var NICKNAMES = {
      "@yearly": "0 0 1 1 *",
      "@annually": "0 0 1 1 *",
      "@monthly": "0 0 1 * *",
      "@weekly": "0 0 * * 0",
      "@daily": "0 0 * * *",
      "@midnight": "0 0 * * *",
      "@hourly": "0 * * * *"
    };
    function resolveNickname(expression) {
      const key = expression.trim().toLowerCase();
      return NICKNAMES[key] ?? expression;
    }
    var convertExpression = /* @__PURE__ */ (() => {
      function appendSecondExpression(expressions) {
        if (expressions.length === 5) {
          return ["0"].concat(expressions);
        }
        return expressions;
      }
      function removeSpaces(str) {
        return str.replace(/\s{2,}/g, " ").trim();
      }
      function normalizeIntegers(expressions) {
        for (let i = 0; i < expressions.length; i++) {
          const numbers = expressions[i].split(",");
          for (let j = 0; j < numbers.length; j++) {
            const token = String(numbers[j]).trim();
            if (/^l$/i.test(token)) {
              numbers[j] = "L";
            } else if (/^l-\d{1,2}$/i.test(token)) {
              numbers[j] = token.toUpperCase();
            } else if (/^[0-7]l$/i.test(token)) {
              numbers[j] = token.toUpperCase();
            } else if (/w/i.test(token)) {
              numbers[j] = token.toUpperCase();
            } else if (token.indexOf("#") !== -1) {
              numbers[j] = token;
            } else if (/^\d+$/.test(token)) {
              numbers[j] = parseInt(token, 10);
            } else {
              numbers[j] = token;
            }
          }
          expressions[i] = numbers;
        }
        return expressions;
      }
      function convertQuestionMarks(expressions) {
        if (expressions[3] === "?")
          expressions[3] = "*";
        if (expressions[5] === "?")
          expressions[5] = "*";
        return expressions;
      }
      function interpret(expression) {
        let expressions = removeSpaces(resolveNickname(`${expression}`)).split(" ");
        expressions = appendSecondExpression(expressions);
        expressions = convertQuestionMarks(expressions);
        expressions[4] = monthNamesConversion(expressions[4]);
        expressions[5] = weekDayNamesConversion(expressions[5]);
        expressions = convertAsterisksToRanges(expressions);
        expressions = convertRanges(expressions);
        expressions = normalizeIntegers(expressions);
        const weekdays = expressions[5];
        for (let i = 0; i < weekdays.length; i++) {
          if (weekdays[i] === 7)
            weekdays[i] = 0;
          else if (typeof weekdays[i] === "string" && weekdays[i].startsWith("7")) {
            weekdays[i] = "0" + weekdays[i].slice(1);
          }
        }
        expressions[5] = [...new Set(weekdays)];
        return expressions;
      }
      return interpret;
    })();
    var LocalizedTime = class {
      timestamp;
      parts;
      timezone;
      constructor(date, timezone) {
        this.timestamp = date.getTime();
        this.timezone = timezone;
        this.parts = buildDateParts(date, timezone);
      }
      toDate() {
        return new Date(this.timestamp);
      }
      toISO() {
        const gmt = this.parts.gmt.replace(/^GMT/, "");
        const offset = gmt ? gmt : "Z";
        const pad2 = (n) => String(n).padStart(2, "0");
        return `${this.parts.year}-${pad2(this.parts.month)}-${pad2(this.parts.day)}T${pad2(this.parts.hour)}:${pad2(this.parts.minute)}:${pad2(this.parts.second)}.${String(this.parts.millisecond).padStart(3, "0")}` + offset;
      }
      getParts() {
        return this.parts;
      }
    };
    function getOffsetMinutes(date, timezone) {
      const offset = parseOffsetMinutes(getTimezoneGMT(date, timezone).replace(/^GMT/, "") || "Z");
      return offset ?? 0;
    }
    function readsBackTo(timestamp, parts, timezone) {
      const p = buildDateParts(new Date(timestamp), timezone);
      return p.year === parts.year && p.month === parts.month && p.day === parts.day && p.hour === parts.hour && p.minute === parts.minute && p.second === parts.second;
    }
    function localTimeToTimestamp(parts, timezone) {
      const guess = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second, parts.millisecond);
      const firstOffset = getOffsetMinutes(new Date(guess), timezone);
      const candidate1 = guess - firstOffset * 6e4;
      const secondOffset = getOffsetMinutes(new Date(candidate1), timezone);
      if (secondOffset === firstOffset) {
        return candidate1;
      }
      const candidate2 = guess - secondOffset * 6e4;
      if (readsBackTo(candidate1, parts, timezone))
        return candidate1;
      if (readsBackTo(candidate2, parts, timezone))
        return candidate2;
      return Math.max(candidate1, candidate2);
    }
    var partsFormatterCache = /* @__PURE__ */ new Map();
    var offsetFormatterCache = /* @__PURE__ */ new Map();
    function getPartsFormatter(timezone) {
      const key = timezone ?? "";
      let formatter = partsFormatterCache.get(key);
      if (!formatter) {
        const dftOptions = {
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          weekday: "short",
          hour12: false
        };
        if (timezone) {
          dftOptions.timeZone = timezone;
        }
        formatter = new Intl.DateTimeFormat("en-US", dftOptions);
        partsFormatterCache.set(key, formatter);
      }
      return formatter;
    }
    function getOffsetFormatter(timezone) {
      const key = timezone ?? "";
      let formatter = offsetFormatterCache.get(key);
      if (!formatter) {
        formatter = new Intl.DateTimeFormat("en-US", {
          timeZone: timezone,
          timeZoneName: "shortOffset"
        });
        offsetFormatterCache.set(key, formatter);
      }
      return formatter;
    }
    function buildDateParts(date, timezone) {
      const dateFormat = getPartsFormatter(timezone);
      const parts = dateFormat.formatToParts(date).filter((part) => {
        return part.type !== "literal";
      }).reduce((acc, part) => {
        acc[part.type] = part.value;
        return acc;
      }, {});
      const result = {
        day: parseInt(parts.day),
        month: parseInt(parts.month),
        year: parseInt(parts.year),
        hour: parts.hour === "24" ? 0 : parseInt(parts.hour),
        minute: parseInt(parts.minute),
        second: parseInt(parts.second),
        millisecond: date.getMilliseconds(),
        weekday: parts.weekday
      };
      let gmt;
      Object.defineProperty(result, "gmt", {
        enumerable: true,
        configurable: true,
        get() {
          return gmt ??= getTimezoneGMT(date, timezone);
        }
      });
      return result;
    }
    function parseOffsetMinutes(isoString) {
      if (isoString.endsWith("Z"))
        return 0;
      const match = isoString.match(/([+-])(\d{2}):(\d{2})$/);
      if (!match)
        return null;
      const sign = match[1] === "+" ? 1 : -1;
      return sign * (parseInt(match[2]) * 60 + parseInt(match[3]));
    }
    function getTimezoneGMT(date, timezone) {
      const fmt = getOffsetFormatter(timezone);
      const parts = fmt.formatToParts(date);
      const tzPart = parts.find((p) => p.type === "timeZoneName");
      if (!tzPart)
        return "Z";
      const tzValue = tzPart.value;
      if (tzValue === "GMT")
        return "Z";
      const match = tzValue.match(/^GMT([+-])(\d{1,2})(?::(\d{2}))?$/);
      if (!match)
        return "Z";
      const sign = match[1];
      const hoursNum = parseInt(match[2]);
      const minutesNum = parseInt(match[3] || "0");
      if (hoursNum === 0 && minutesNum === 0)
        return "Z";
      const hours = match[2].padStart(2, "0");
      const minutes = (match[3] || "00").padStart(2, "0");
      return `GMT${sign}${hours}:${minutes}`;
    }
    var LAST_DAY_TOKEN = "L";
    var WEEKDAY_TOKEN = /^(\d{1,2}|L)W$/;
    var LAST_DAY_OFFSET_TOKEN = /^L-(\d{1,2})$/;
    function lastDayOfMonth(year, month) {
      return new Date(Date.UTC(year, month, 0)).getUTCDate();
    }
    function nearestWeekday(year, month, target) {
      const last = lastDayOfMonth(year, month);
      if (target < 1 || target > last)
        return -1;
      const weekday = new Date(Date.UTC(year, month - 1, target)).getUTCDay();
      if (weekday === 6)
        return target === 1 ? target + 2 : target - 1;
      if (weekday === 0)
        return target === last ? target - 2 : target + 1;
      return target;
    }
    function matchesDayOfMonth(field, year, month, day) {
      for (const value of field) {
        if (value === day)
          return true;
        if (value === LAST_DAY_TOKEN && day === lastDayOfMonth(year, month))
          return true;
        if (typeof value === "string") {
          const weekdayMatch = WEEKDAY_TOKEN.exec(value);
          if (weekdayMatch) {
            const target = weekdayMatch[1] === LAST_DAY_TOKEN ? lastDayOfMonth(year, month) : parseInt(weekdayMatch[1], 10);
            if (nearestWeekday(year, month, target) === day)
              return true;
          }
          const offsetMatch = LAST_DAY_OFFSET_TOKEN.exec(value);
          if (offsetMatch) {
            const target = lastDayOfMonth(year, month) - parseInt(offsetMatch[1], 10);
            if (target >= 1 && target === day)
              return true;
          }
        }
      }
      return false;
    }
    var LAST_WEEKDAY_REGEX = /^([0-7])L$/i;
    var NTH_WEEKDAY_REGEX = /^([0-7])#([1-5])$/;
    function parseLastWeekdayToken(value) {
      if (typeof value !== "string")
        return null;
      const match = LAST_WEEKDAY_REGEX.exec(value);
      if (!match)
        return null;
      const weekday = parseInt(match[1], 10);
      return weekday === 7 ? 0 : weekday;
    }
    function isLastWeekdayOfMonth(year, month, day) {
      const date = new Date(Date.UTC(year, month - 1, day));
      const inSevenDays = new Date(date.getTime());
      inSevenDays.setUTCDate(inSevenDays.getUTCDate() + 7);
      return inSevenDays.getUTCMonth() + 1 !== month;
    }
    function isNthWeekdayToken(value) {
      return typeof value === "string" && NTH_WEEKDAY_REGEX.test(value);
    }
    function parseNthWeekday(value) {
      if (typeof value !== "string")
        return null;
      const match = NTH_WEEKDAY_REGEX.exec(value);
      if (!match)
        return null;
      const weekday = parseInt(match[1], 10) % 7;
      const nth = parseInt(match[2], 10);
      return { weekday, nth };
    }
    function occurrenceInMonth(day) {
      return Math.floor((day - 1) / 7) + 1;
    }
    function matchesNthWeekday(token, year, month, day) {
      const parsed = parseNthWeekday(token);
      if (!parsed)
        return false;
      const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
      if (weekday !== parsed.weekday)
        return false;
      return occurrenceInMonth(day) === parsed.nth;
    }
    function matchesDayOfWeek(field, year, month, day, weekday) {
      for (const value of field) {
        if (value === weekday)
          return true;
        if (isNthWeekdayToken(value)) {
          if (matchesNthWeekday(value, year, month, day))
            return true;
          continue;
        }
        const lastWeekday = parseLastWeekdayToken(value);
        if (lastWeekday !== null && lastWeekday === weekday && isLastWeekdayOfMonth(year, month, day)) {
          return true;
        }
      }
      return false;
    }
    var MAX_DAYS = 366 * 100;
    var MatcherWalker = class {
      baseDate;
      timeMatcher;
      timezone;
      seconds;
      minutes;
      hours;
      days;
      months;
      weekdays;
      constructor(timeMatcher, baseDate, timezone) {
        this.baseDate = baseDate;
        this.timeMatcher = timeMatcher;
        this.timezone = timezone;
        const expressions = timeMatcher.expressions;
        this.seconds = sortedAsc(expressions[0]);
        this.minutes = sortedAsc(expressions[1]);
        this.hours = sortedAsc(expressions[2]);
        this.days = expressions[3];
        this.months = expressions[4];
        this.weekdays = expressions[5];
      }
      isMatching() {
        return this.timeMatcher.match(this.baseDate);
      }
      matchNext() {
        const months = this.months;
        const days = this.days;
        const baseMs = Math.floor(this.baseDate.getTime() / 1e3) * 1e3;
        const baseParts = new LocalizedTime(new Date(baseMs), this.timezone).getParts();
        let { year, month, day } = baseParts;
        for (let i = 0; i < MAX_DAYS; i++) {
          if (months.includes(month) && matchesDayOfMonth(days, year, month, day) && this.matchesWeekday(year, month, day)) {
            const lowerBound = i === 0 ? baseParts : null;
            const found = this.firstTimeOnDay(year, month, day, lowerBound, baseMs);
            if (found !== null) {
              return new LocalizedTime(new Date(found), this.timezone);
            }
          }
          ({ year, month, day } = nextDay(year, month, day));
        }
        throw new Error("Could not find next matching date within reasonable time range");
      }
      firstTimeOnDay(year, month, day, lowerBound, baseMs) {
        const { seconds, minutes, hours } = this;
        for (const hour of hours) {
          if (lowerBound && hour < lowerBound.hour)
            continue;
          for (const minute of minutes) {
            for (const second of seconds) {
              if (lowerBound && !isLaterInDay(hour, minute, second, lowerBound))
                continue;
              const ts = localTimeToTimestamp({ year, month, day, hour, minute, second, millisecond: 0 }, this.timezone);
              if (ts > baseMs && this.timeMatcher.match(new Date(ts))) {
                return ts;
              }
            }
          }
        }
        return null;
      }
      matchesWeekday(year, month, day) {
        const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
        return matchesDayOfWeek(this.weekdays, year, month, day, weekday);
      }
    };
    function nextDay(year, month, day) {
      const d = new Date(Date.UTC(year, month - 1, day + 1));
      return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
    }
    function sortedAsc(values) {
      return [...values].sort((a, b) => a - b);
    }
    function isLaterInDay(hour, minute, second, bound) {
      return hour * 3600 + minute * 60 + second > bound.hour * 3600 + bound.minute * 60 + bound.second;
    }
    function matchValue(allowedValues, value) {
      return allowedValues.indexOf(value) !== -1;
    }
    var TimeMatcher = class {
      timezone;
      pattern;
      expressions;
      constructor(pattern, timezone) {
        this.timezone = timezone;
        this.pattern = pattern;
        this.expressions = convertExpression(pattern);
      }
      match(date) {
        const localizedTime = new LocalizedTime(date, this.timezone);
        const parts = localizedTime.getParts();
        const runOnSecond = matchValue(this.expressions[0], parts.second);
        const runOnMinute = matchValue(this.expressions[1], parts.minute);
        const runOnHour = matchValue(this.expressions[2], parts.hour);
        const runOnDay = matchesDayOfMonth(this.expressions[3], parts.year, parts.month, parts.day);
        const runOnMonth = matchValue(this.expressions[4], parts.month);
        const weekday = parseInt(weekDayNamesConversion(parts.weekday));
        const runOnWeekDay = matchesDayOfWeek(this.expressions[5], parts.year, parts.month, parts.day, weekday);
        return runOnSecond && runOnMinute && runOnHour && runOnDay && runOnMonth && runOnWeekDay;
      }
      getNextMatch(date) {
        const walker = new MatcherWalker(this, date, this.timezone);
        const next = walker.matchNext();
        return next.toDate();
      }
    };
    var allowedTransitions = {
      "stopped": ["stopped", "idle", "destroyed"],
      "idle": ["idle", "running", "stopped", "destroyed"],
      "running": ["running", "idle", "stopped", "destroyed"],
      "destroyed": ["destroyed"]
    };
    var StateMachine = class {
      state;
      constructor(initial = "stopped") {
        this.state = initial;
      }
      changeState(state) {
        if (allowedTransitions[this.state].includes(state)) {
          this.state = state;
        } else {
          throw new Error(`invalid transition from ${this.state} to ${state}`);
        }
      }
    };
    var EnvVarRunCoordinator = class {
      envName;
      constructor(envName = "NODE_CRON_RUN") {
        this.envName = envName;
        this.read();
      }
      shouldRun() {
        return this.read();
      }
      read() {
        const value = process.env[this.envName];
        if (value !== "true" && value !== "false") {
          throw new Error(`node-cron: a \`distributed\` task needs ${this.envName} set to 'true' or 'false'. Set it to 'true' on exactly one instance and 'false' on the others, or provide a coordinator via cron.setRunCoordinator(...).`);
        }
        return value === "true";
      }
    };
    var globalRunCoordinator;
    function setRunCoordinator(coordinator) {
      globalRunCoordinator = coordinator;
    }
    function resolveRunCoordinator(perTask) {
      return perTask ?? globalRunCoordinator ?? new EnvVarRunCoordinator();
    }
    var TaskEmitter = class extends events.EventEmitter {
    };
    function safeEmit(emitter, event, context, onError) {
      for (const listener of emitter.listeners(event)) {
        try {
          Promise.resolve(listener(context)).catch(onError);
        } catch (error) {
          onError(error);
        }
      }
    }
    var InlineScheduledTask = class {
      emitter;
      cronExpression;
      timeMatcher;
      runner;
      id;
      name;
      stateMachine;
      timezone;
      logger;
      suppressMissedWarning;
      _lastRun = null;
      constructor(cronExpression, taskFn, options) {
        this.emitter = new TaskEmitter();
        this.cronExpression = cronExpression;
        this.id = createID();
        this.name = options?.name || this.id;
        this.timezone = options?.timezone;
        this.logger = options?.logger || logger;
        this.suppressMissedWarning = options?.suppressMissedWarning || false;
        this.timeMatcher = new TimeMatcher(cronExpression, options?.timezone);
        this.stateMachine = new StateMachine();
        const runnerOptions = {
          timezone: options?.timezone,
          noOverlap: options?.noOverlap,
          maxExecutions: options?.maxExecutions,
          maxRandomDelay: options?.maxRandomDelay,
          missedExecutionTolerance: options?.missedExecutionTolerance,
          logger: this.logger,
          beforeRun: (date, execution) => {
            if (execution.reason === "scheduled") {
              this.changeState("running");
            }
            this.emit("execution:started", this.createContext(date, execution));
            return true;
          },
          onFinished: (date, execution) => {
            if (execution.reason === "scheduled") {
              this.changeState("idle");
            }
            this.recordLastRun(execution);
            this.emit("execution:finished", this.createContext(date, execution));
            return true;
          },
          onError: (date, error, execution) => {
            this.logger.error(error);
            this.recordLastRun(execution);
            this.emit("execution:failed", this.createContext(date, execution));
            this.changeState("idle");
          },
          onOverlap: (date) => {
            this.emit("execution:overlap", this.createContext(date));
          },
          onMissedExecution: (date) => {
            const handled = this.emitter.listenerCount("execution:missed") > 0;
            if (!this.suppressMissedWarning && !handled) {
              this.logger.warn(`missed execution at ${date}! Possible blocking IO or high CPU user at the same process used by node-cron.`);
            }
            this.emit("execution:missed", this.createContext(date));
          },
          onMaxExecutions: (date) => {
            this.emit("execution:maxReached", this.createContext(date));
            this.destroy();
          },
          runCoordinator: options?.distributed ? resolveRunCoordinator(options?.runCoordinator) : void 0,
          coordinatorKeyPrefix: this.name,
          coordinatorTtl: options?.distributedLease,
          onSkipped: (date, reason) => {
            this.emit("execution:skipped", this.createContext(date, void 0, reason));
          },
          unref: options?.unref
        };
        this.runner = new Runner(this.timeMatcher, (date, execution) => {
          return taskFn(this.createContext(date, execution));
        }, runnerOptions);
      }
      getNextRun() {
        if (this.stateMachine.state !== "stopped") {
          return this.runner.nextRun();
        }
        return null;
      }
      getNextRuns(count) {
        const runs = [];
        let from = /* @__PURE__ */ new Date();
        for (let i = 0; i < count; i++) {
          from = this.timeMatcher.getNextMatch(from);
          runs.push(from);
        }
        return runs;
      }
      match(date) {
        return this.timeMatcher.match(date);
      }
      msToNext() {
        const next = this.getNextRun();
        return next ? next.getTime() - Date.now() : null;
      }
      isBusy() {
        return this.getStatus() === "running";
      }
      runsLeft() {
        if (this.runner.maxExecutions == null)
          return void 0;
        return Math.max(0, this.runner.maxExecutions - this.runner.runCount);
      }
      getPattern() {
        return this.cronExpression;
      }
      lastRun() {
        return this._lastRun;
      }
      recordLastRun(execution) {
        const date = execution.finishedAt;
        const lastRun = { date };
        if (execution.error) {
          lastRun.error = execution.error;
        } else {
          lastRun.result = execution.result;
        }
        this._lastRun = lastRun;
      }
      emit(event, context) {
        safeEmit(this.emitter, event, context, (error) => this.logger.error(error));
      }
      changeState(state) {
        if (this.runner.isStarted()) {
          this.stateMachine.changeState(state);
        }
      }
      start() {
        if (this.stateMachine.state === "destroyed")
          return;
        if (this.runner.isStopped()) {
          this.runner.start();
          this.stateMachine.changeState("idle");
          this.emit("task:started", this.createContext(/* @__PURE__ */ new Date()));
        }
      }
      stop() {
        if (this.runner.isStarted()) {
          this.runner.stop();
          this.stateMachine.changeState("stopped");
          this.emit("task:stopped", this.createContext(/* @__PURE__ */ new Date()));
        }
      }
      getStatus() {
        return this.stateMachine.state;
      }
      unref() {
        this.runner.setUnref(true);
      }
      ref() {
        this.runner.setUnref(false);
      }
      destroy() {
        if (this.stateMachine.state === "destroyed")
          return;
        this.stop();
        this.stateMachine.changeState("destroyed");
        this.emit("task:destroyed", this.createContext(/* @__PURE__ */ new Date()));
      }
      execute(executionId) {
        const id = executionId ?? createID();
        return new Promise((resolve6, reject) => {
          const onFail = (context) => {
            if (context.execution?.id !== id)
              return;
            this.off("execution:finished", onFinished);
            this.off("execution:failed", onFail);
            reject(context.execution?.error);
          };
          const onFinished = (context) => {
            if (context.execution?.id !== id)
              return;
            this.off("execution:finished", onFinished);
            this.off("execution:failed", onFail);
            resolve6(context.execution?.result);
          };
          this.on("execution:finished", onFinished);
          this.on("execution:failed", onFail);
          this.runner.execute(id);
        });
      }
      on(event, fun) {
        this.emitter.on(event, fun);
      }
      off(event, fun) {
        this.emitter.off(event, fun);
      }
      once(event, fun) {
        this.emitter.once(event, fun);
      }
      createContext(executionDate, execution, reason) {
        const localTime2 = new LocalizedTime(executionDate, this.timezone);
        const ctx = {
          date: localTime2.toDate(),
          dateLocalIso: localTime2.toISO(),
          triggeredAt: /* @__PURE__ */ new Date(),
          task: this,
          execution
        };
        if (reason)
          ctx.reason = reason;
        return ctx;
      }
    };
    exports2.InlineScheduledTask = InlineScheduledTask;
    exports2.LocalizedTime = LocalizedTime;
    exports2.StateMachine = StateMachine;
    exports2.TimeMatcher = TimeMatcher;
    exports2.convertExpression = convertExpression;
    exports2.createID = createID;
    exports2.isNthWeekdayToken = isNthWeekdayToken;
    exports2.logger = logger;
    exports2.noopLogger = noopLogger;
    exports2.resolveNickname = resolveNickname;
    exports2.resolveRunCoordinator = resolveRunCoordinator;
    exports2.setLogger = setLogger;
    exports2.setRunCoordinator = setRunCoordinator;
  }
});

// node_modules/node-cron/dist/node-cron.cjs
var require_node_cron = __commonJS({
  "node_modules/node-cron/dist/node-cron.cjs"(exports2) {
    "use strict";
    Object.defineProperty(exports2, "__esModule", { value: true });
    var inlineScheduledTask = require_shared();
    var path9 = require("path");
    var url = require("url");
    var child_process = require("child_process");
    var events = require("events");
    require("node:crypto");
    var tasks = /* @__PURE__ */ new Map();
    var TaskRegistry = class {
      add(task) {
        if (this.has(task.id)) {
          throw Error(`task ${task.id} already registered!`);
        }
        tasks.set(task.id, task);
        task.on("task:destroyed", () => {
          this.remove(task);
        });
      }
      get(taskId) {
        return tasks.get(taskId);
      }
      remove(task) {
        if (this.has(task.id)) {
          tasks.delete(task.id);
          task.destroy();
        }
      }
      all() {
        return tasks;
      }
      has(taskId) {
        return tasks.has(taskId);
      }
      killAll() {
        tasks.forEach((id) => this.remove(id));
      }
    };
    var validationRegex = /^(?:\d+|\*|\*\/\d+)$/;
    var ALLOWED_CHARS_REGEX = /^[a-zA-Z0-9-*/,#? ]+$/;
    function splitFields(resolved) {
      return resolved.replace(/\s{2,}/g, " ").trim().split(" ");
    }
    function isValidExpression(expression, min, max) {
      const options = expression;
      for (const option of options) {
        const optionAsInt = parseInt(option, 10);
        if (!Number.isNaN(optionAsInt) && (optionAsInt < min || optionAsInt > max) || !validationRegex.test(option))
          return false;
      }
      return true;
    }
    function isInvalidSecond(expression) {
      return !isValidExpression(expression, 0, 59);
    }
    function isInvalidMinute(expression) {
      return !isValidExpression(expression, 0, 59);
    }
    function isInvalidHour(expression) {
      return !isValidExpression(expression, 0, 23);
    }
    var DAY_OF_MONTH_W_TOKEN = /^(\d{1,2}|L)W$/i;
    var DAY_OF_MONTH_OFFSET_TOKEN = /^L-(\d{1,2})$/i;
    function isInvalidDayOfMonth(expression) {
      const days = expression.filter((value) => {
        if (value === "L")
          return false;
        const weekday = DAY_OF_MONTH_W_TOKEN.exec(String(value));
        if (weekday) {
          if (weekday[1] === "L")
            return false;
          const target = parseInt(weekday[1], 10);
          return target < 1 || target > 31;
        }
        const offset = DAY_OF_MONTH_OFFSET_TOKEN.exec(String(value));
        if (offset) {
          const n = parseInt(offset[1], 10);
          return n < 1 || n > 30;
        }
        return true;
      });
      return !isValidExpression(days, 1, 31);
    }
    function hasInvalidWModifier(rawDayOfMonth) {
      if (!/w/i.test(rawDayOfMonth))
        return false;
      return rawDayOfMonth.split(",").some((token) => {
        const value = token.trim();
        if (!/w/i.test(value))
          return false;
        return !DAY_OF_MONTH_W_TOKEN.test(value);
      });
    }
    function isInvalidMonth(expression) {
      return !isValidExpression(expression, 1, 12);
    }
    function isInvalidWeekDay(expression) {
      const days = expression.filter((value) => !inlineScheduledTask.isNthWeekdayToken(value) && !/^[0-7]L$/.test(value));
      return !isValidExpression(days, 0, 7);
    }
    var MAX_DAYS_IN_MONTH = {
      1: 31,
      2: 29,
      3: 31,
      4: 30,
      5: 31,
      6: 30,
      7: 31,
      8: 31,
      9: 30,
      10: 31,
      11: 30,
      12: 31
    };
    function isImpossibleDayOfMonth(days, months) {
      if (days.some((day) => typeof day !== "number"))
        return false;
      return !months.some((month) => days.some((day) => day <= MAX_DAYS_IN_MONTH[month]));
    }
    function validateFields(patterns, executablePatterns) {
      if (isInvalidSecond(executablePatterns[0]))
        throw new Error(`${patterns[0]} is a invalid expression for second`);
      if (isInvalidMinute(executablePatterns[1]))
        throw new Error(`${patterns[1]} is a invalid expression for minute`);
      if (isInvalidHour(executablePatterns[2]))
        throw new Error(`${patterns[2]} is a invalid expression for hour`);
      if (isInvalidDayOfMonth(executablePatterns[3]) || hasInvalidWModifier(patterns[3]))
        throw new Error(`${patterns[3]} is a invalid expression for day of month`);
      if (isInvalidMonth(executablePatterns[4]))
        throw new Error(`${patterns[4]} is a invalid expression for month`);
      if (isInvalidWeekDay(executablePatterns[5]))
        throw new Error(`${patterns[5]} is a invalid expression for week day`);
      if (isImpossibleDayOfMonth(executablePatterns[3], executablePatterns[4]))
        throw new Error(`${patterns[3]} ${patterns[4]} is an impossible day of month for the given month`);
    }
    var FIELDS = [
      { key: "second", label: "second", invalid: isInvalidSecond },
      { key: "minute", label: "minute", invalid: isInvalidMinute },
      { key: "hour", label: "hour", invalid: isInvalidHour },
      { key: "dayOfMonth", label: "day of month", invalid: isInvalidDayOfMonth },
      { key: "month", label: "month", invalid: isInvalidMonth },
      { key: "dayOfWeek", label: "week day", invalid: isInvalidWeekDay }
    ];
    function validateDetailed$1(pattern) {
      if (typeof pattern !== "string")
        return { valid: false, errors: [{ field: "expression", message: "pattern must be a string" }] };
      const resolved = inlineScheduledTask.resolveNickname(pattern);
      if (!ALLOWED_CHARS_REGEX.test(resolved))
        return { valid: false, errors: [{ field: "expression", value: pattern, message: "pattern includes illegal characters" }] };
      const raw = splitFields(resolved);
      if (raw.length !== 5 && raw.length !== 6)
        return { valid: false, errors: [{ field: "expression", value: pattern, message: `expected 5 or 6 fields but got ${raw.length}` }] };
      const patterns = raw.length === 5 ? ["0", ...raw] : raw;
      const executable = inlineScheduledTask.convertExpression(pattern);
      const errors = [];
      FIELDS.forEach((f, i) => {
        const rawWMisuse = f.key === "dayOfMonth" && hasInvalidWModifier(patterns[i]);
        if (f.invalid(executable[i]) || rawWMisuse)
          errors.push({ field: f.key, value: patterns[i], message: `${patterns[i]} is a invalid expression for ${f.label}` });
      });
      if (!errors.length && isImpossibleDayOfMonth(executable[3], executable[4])) {
        errors.push({
          field: "dayOfMonth",
          value: patterns[3],
          message: `${patterns[3]} ${patterns[4]} is an impossible day of month for the given month`
        });
      }
      if (errors.length)
        return { valid: false, errors };
      return {
        valid: true,
        errors: [],
        fields: {
          second: executable[0],
          minute: executable[1],
          hour: executable[2],
          dayOfMonth: executable[3],
          month: executable[4],
          dayOfWeek: executable[5]
        }
      };
    }
    function parse$1(pattern) {
      const result = validateDetailed$1(pattern);
      if (!result.valid)
        throw new Error(result.errors[0].message);
      return result.fields;
    }
    function validate$1(pattern) {
      if (typeof pattern !== "string")
        throw new TypeError("pattern must be a string!");
      const resolved = inlineScheduledTask.resolveNickname(pattern);
      if (!ALLOWED_CHARS_REGEX.test(resolved))
        throw new TypeError("pattern includes illegal characters!");
      const raw = splitFields(resolved);
      if (raw.length !== 5 && raw.length !== 6)
        throw new Error(`expected 5 or 6 fields but got ${raw.length}`);
      const patterns = raw.length === 5 ? ["0", ...raw] : raw;
      const executablePatterns = inlineScheduledTask.convertExpression(resolved);
      validateFields(patterns, executablePatterns);
    }
    var daemonPath = path9.resolve(path9.dirname(__filename), "daemon.cjs");
    var TaskEmitter = class extends events.EventEmitter {
    };
    var BackgroundScheduledTask = class {
      emitter;
      id;
      name;
      cronExpression;
      taskPath;
      options;
      forkProcess;
      stateMachine;
      logger;
      suppressMissedWarning;
      timeMatcher;
      runCount;
      runCoordinator;
      _lastRun = null;
      executing = false;
      killPending = false;
      pendingKillCleanup;
      currentExecution;
      killRequested = false;
      startPromise;
      constructor(cronExpression, taskPath, options) {
        this.cronExpression = cronExpression;
        this.taskPath = taskPath;
        this.options = options;
        this.id = inlineScheduledTask.createID();
        this.name = options?.name || this.id;
        this.emitter = new TaskEmitter();
        this.stateMachine = new inlineScheduledTask.StateMachine("stopped");
        this.timeMatcher = new inlineScheduledTask.TimeMatcher(cronExpression, options?.timezone);
        this.runCount = 0;
        this.on("execution:started", (context) => {
          if (context?.execution?.reason === "scheduled")
            this.runCount++;
          this.executing = true;
          this.currentExecution = context?.execution;
        });
        this.on("execution:finished", (context) => {
          this.executing = false;
          this.currentExecution = void 0;
          this.recordLastRun(context.execution);
        });
        this.on("execution:failed", (context) => {
          this.executing = false;
          this.currentExecution = void 0;
          this.recordLastRun(context.execution);
        });
        this.logger = options?.logger || inlineScheduledTask.logger;
        this.suppressMissedWarning = options?.suppressMissedWarning || false;
        this.runCoordinator = options?.distributed ? inlineScheduledTask.resolveRunCoordinator(options?.runCoordinator) : void 0;
        this.on("task:stopped", () => {
          this.killForkWhenSettled();
          if (this.stateMachine.state !== "destroyed") {
            this.stateMachine.changeState("stopped");
          }
        });
        this.on("task:destroyed", () => {
          this.killForkWhenSettled();
          this.stateMachine.changeState("destroyed");
        });
      }
      getNextRun() {
        if (this.stateMachine.state !== "stopped") {
          return this.timeMatcher.getNextMatch(/* @__PURE__ */ new Date());
        }
        return null;
      }
      getNextRuns(count) {
        const runs = [];
        let from = /* @__PURE__ */ new Date();
        for (let i = 0; i < count; i++) {
          from = this.timeMatcher.getNextMatch(from);
          runs.push(from);
        }
        return runs;
      }
      match(date) {
        return this.timeMatcher.match(date);
      }
      msToNext() {
        const next = this.getNextRun();
        return next ? next.getTime() - Date.now() : null;
      }
      isBusy() {
        return this.getStatus() === "running";
      }
      runsLeft() {
        if (this.options?.maxExecutions == null)
          return void 0;
        return Math.max(0, this.options.maxExecutions - this.runCount);
      }
      getPattern() {
        return this.cronExpression;
      }
      lastRun() {
        return this._lastRun;
      }
      recordLastRun(execution) {
        if (!execution)
          return;
        const raw = execution.finishedAt ?? execution.startedAt;
        const date = raw ? new Date(raw) : /* @__PURE__ */ new Date();
        const lastRun = { date };
        if (execution.error) {
          lastRun.error = execution.error;
        } else {
          lastRun.result = execution.result;
        }
        this._lastRun = lastRun;
      }
      killForkWhenSettled() {
        if (!this.forkProcess)
          return;
        if (!this.executing) {
          this.killFork();
          return;
        }
        if (this.killPending)
          return;
        this.killPending = true;
        const onSettled = () => this.killFork();
        this.once("execution:finished", onSettled);
        this.once("execution:failed", onSettled);
        this.pendingKillCleanup = () => {
          this.off("execution:finished", onSettled);
          this.off("execution:failed", onSettled);
        };
      }
      clearPendingKillWait() {
        this.pendingKillCleanup?.();
        this.pendingKillCleanup = void 0;
        this.killPending = false;
      }
      killFork() {
        this.clearPendingKillWait();
        this.killRequested = true;
        this.forkProcess?.kill();
        this.forkProcess = void 0;
      }
      handleUnexpectedExit(code, signal) {
        this.clearPendingKillWait();
        const erro = new Error(`daemon exited unexpectedly (code ${code}, signal ${signal})`);
        this.logger.error(erro);
        if (this.executing) {
          const execution = { id: inlineScheduledTask.createID(), reason: "scheduled", ...this.currentExecution, error: erro, finishedAt: /* @__PURE__ */ new Date() };
          this.emitter.emit("execution:failed", this.createContext(/* @__PURE__ */ new Date(), execution));
        }
        try {
          this.stateMachine.changeState("stopped");
        } catch (err) {
          this.logger.error(err);
        }
        const context = this.createContext(/* @__PURE__ */ new Date());
        context.error = erro;
        this.emitter.emit("task:failed", context);
        this.forkProcess = void 0;
      }
      start() {
        if (this.stateMachine.state === "destroyed") {
          return Promise.resolve();
        }
        if (this.startPromise) {
          return this.startPromise;
        }
        if (this.forkProcess) {
          return Promise.resolve();
        }
        this.startPromise = this.forkAndStart().finally(() => {
          this.startPromise = void 0;
        });
        return this.startPromise;
      }
      forkAndStart() {
        return new Promise((resolve6, reject) => {
          const startTimeout = this.options?.startTimeout ?? 5e3;
          const failStart = (error) => {
            clearTimeout(timeout);
            this.killFork();
            reject(error);
          };
          const timeout = setTimeout(() => {
            failStart(new Error(`Start operation timed out after ${startTimeout}ms. The background task file may have failed to load or taken too long to import; verify it runs on its own and consider increasing the \`startTimeout\` option.`));
          }, startTimeout);
          this.killRequested = false;
          let startSucceeded = false;
          try {
            this.forkProcess = child_process.fork(daemonPath);
            this.forkProcess.on("error", (err) => {
              failStart(new Error(`Error on daemon: ${err.message}`));
            });
            this.forkProcess.on("exit", (code, signal) => {
              if (this.killRequested) {
                this.killRequested = false;
                return;
              }
              if (code !== 0 && signal !== "SIGTERM") {
                if (startSucceeded) {
                  this.handleUnexpectedExit(code, signal);
                  return;
                }
                const erro = new Error(`node-cron daemon exited with code ${code || signal}`);
                this.logger.error(erro);
                failStart(erro);
              }
            });
            this.forkProcess.on("message", (message) => {
              if (message.type === "coordinator:shouldRun") {
                void this.handleShouldRun(message);
                return;
              }
              if (message.type === "coordinator:complete") {
                this.runCoordinator?.onComplete?.(message.key)?.catch?.((err) => this.logger.error("Run coordinator onComplete failed", err));
                return;
              }
              if (message.event === "daemon:error") {
                failStart(message.jsonError ? deserializeError(message.jsonError) : new Error("Background task failed to start"));
                return;
              }
              if (message.jsonError) {
                if (message.context?.execution) {
                  message.context.execution.error = deserializeError(message.jsonError);
                  delete message.jsonError;
                }
              }
              if (message.context?.task?.state) {
                this.stateMachine.changeState(message.context?.task?.state);
              }
              if (message.context) {
                const execution = message.context?.execution;
                delete execution?.hasError;
                const context = this.createContext(new Date(message.context.date), execution, message.context.reason);
                this.logEvent(message.event, context);
                this.emitter.emit(message.event, context);
              }
            });
            this.once("task:started", () => {
              startSucceeded = true;
              this.stateMachine.changeState("idle");
              clearTimeout(timeout);
              resolve6(void 0);
            });
            this.forkProcess.send({
              command: "task:start",
              path: this.taskPath,
              cron: this.cronExpression,
              options: serializableOptions(this.options)
            });
          } catch (error) {
            failStart(error);
          }
        });
      }
      stop() {
        return new Promise((resolve6, reject) => {
          if (this.stateMachine.state === "destroyed") {
            return resolve6(void 0);
          }
          if (!this.forkProcess) {
            this.emitter.emit("task:stopped");
            return resolve6(void 0);
          }
          const timeoutId = setTimeout(() => {
            clearTimeout(timeoutId);
            this.killFork();
            reject(new Error("Stop operation timed out"));
          }, 5e3);
          const cleanupAndResolve = () => {
            clearTimeout(timeoutId);
            this.off("task:stopped", onStopped);
            resolve6(void 0);
          };
          const onStopped = () => {
            cleanupAndResolve();
          };
          this.once("task:stopped", onStopped);
          this.forkProcess.send({
            command: "task:stop"
          });
        });
      }
      getStatus() {
        return this.stateMachine.state;
      }
      unref() {
        if (!this.forkProcess)
          return;
        this.forkProcess.unref();
        this.forkProcess.channel?.unref();
      }
      ref() {
        if (!this.forkProcess)
          return;
        this.forkProcess.ref();
        this.forkProcess.channel?.ref();
      }
      destroy() {
        return new Promise((resolve6, reject) => {
          if (this.stateMachine.state === "destroyed") {
            return resolve6(void 0);
          }
          if (!this.forkProcess) {
            this.emitter.emit("task:destroyed");
            return resolve6(void 0);
          }
          const timeoutId = setTimeout(() => {
            clearTimeout(timeoutId);
            this.killFork();
            reject(new Error("Destroy operation timed out"));
          }, 5e3);
          const onDestroy = () => {
            clearTimeout(timeoutId);
            this.off("task:destroyed", onDestroy);
            resolve6(void 0);
          };
          this.once("task:destroyed", onDestroy);
          this.forkProcess.send({
            command: "task:destroy"
          });
        });
      }
      execute() {
        return new Promise((resolve6, reject) => {
          if (!this.forkProcess) {
            return reject(new Error("Cannot execute background task because it hasn't been started yet. Please initialize the task using the start() method before attempting to execute it."));
          }
          const executionId = inlineScheduledTask.createID();
          let timeoutId;
          if (typeof this.options?.executeTimeout === "number") {
            timeoutId = setTimeout(() => {
              cleanupListeners();
              reject(new Error("Execution timeout exceeded"));
            }, this.options.executeTimeout);
          }
          const cleanupListeners = () => {
            if (timeoutId)
              clearTimeout(timeoutId);
            this.off("execution:finished", onFinished);
            this.off("execution:failed", onFail);
          };
          const onFinished = (context) => {
            if (context.execution?.id !== executionId)
              return;
            cleanupListeners();
            resolve6(context.execution?.result);
          };
          const onFail = (context) => {
            if (context.execution?.id !== executionId)
              return;
            cleanupListeners();
            reject(context.execution?.error || new Error("Execution failed without specific error"));
          };
          this.on("execution:finished", onFinished);
          this.on("execution:failed", onFail);
          this.forkProcess.send({
            command: "task:execute",
            executionId
          });
        });
      }
      async handleShouldRun(message) {
        let allowed = false;
        let error;
        try {
          allowed = this.runCoordinator ? await this.runCoordinator.shouldRun(message.key, message.ttlMs) : false;
        } catch (err) {
          error = err?.message ?? String(err);
        }
        this.forkProcess?.send({ type: "coordinator:result", reqId: message.reqId, allowed, error });
      }
      on(event, fun) {
        this.emitter.on(event, fun);
      }
      off(event, fun) {
        this.emitter.off(event, fun);
      }
      once(event, fun) {
        this.emitter.once(event, fun);
      }
      logEvent(event, context) {
        switch (event) {
          case "execution:missed": {
            const handled = this.emitter.listenerCount("execution:missed") > 0;
            if (!this.suppressMissedWarning && !handled) {
              this.logger.warn(`missed execution at ${context.date}! Possible blocking IO or high CPU user at the same process used by node-cron.`);
            }
            break;
          }
          case "execution:overlap":
            if (this.options?.noOverlap) {
              this.logger.warn("task still running, new execution blocked by overlap prevention!");
            }
            break;
          case "execution:failed":
            if (context.execution?.error) {
              this.logger.error(context.execution.error);
            }
            break;
        }
      }
      createContext(executionDate, execution, reason) {
        const localTime2 = new inlineScheduledTask.LocalizedTime(executionDate, this.options?.timezone);
        const ctx = {
          date: localTime2.toDate(),
          dateLocalIso: localTime2.toISO(),
          triggeredAt: /* @__PURE__ */ new Date(),
          task: this,
          execution
        };
        if (reason)
          ctx.reason = reason;
        return ctx;
      }
    };
    function serializableOptions(options) {
      if (!options)
        return options;
      const { logger: _logger, runCoordinator: _runCoordinator, ...rest } = options;
      return rest;
    }
    function deserializeError(str) {
      const data = JSON.parse(str);
      const Err = globalThis[data.name] || Error;
      const err = new Err(data.message);
      if (data.stack) {
        err.stack = data.stack;
      }
      Object.keys(data).forEach((key) => {
        if (!["name", "message", "stack"].includes(key)) {
          err[key] = data[key];
        }
      });
      return err;
    }
    var moduleFilename = __filename;
    var registry = new TaskRegistry();
    function schedule(expression, func, options) {
      const task = createTask(expression, func, options);
      let started;
      try {
        started = task.start();
      } catch (error) {
        registry.remove(task);
        throw error;
      }
      if (started && typeof started.catch === "function") {
        started.catch((error) => {
          (options?.logger || inlineScheduledTask.logger).error(`Failed to start scheduled task: ${error?.message ?? error}`);
        });
      }
      return task;
    }
    function createTask(expression, func, options) {
      parse$1(expression);
      if (options?.distributed && !options.name) {
        throw new Error("`distributed` requires a `name` (it forms the coordination key shared across instances).");
      }
      let task;
      if (func instanceof Function) {
        task = new inlineScheduledTask.InlineScheduledTask(expression, func, options);
      } else {
        const taskPath = solvePath(func);
        task = new BackgroundScheduledTask(expression, taskPath, options);
      }
      registry.add(task);
      return task;
    }
    function solvePath(filePath) {
      if (path9.isAbsolute(filePath))
        return url.pathToFileURL(filePath).href;
      if (filePath.startsWith("file://"))
        return filePath;
      const stackLines = new Error().stack?.split("\n");
      if (stackLines) {
        stackLines?.shift();
        const callerLine = stackLines?.find((line) => {
          return line.indexOf(moduleFilename) === -1;
        });
        const match = callerLine?.match(/(file:\/\/)?(((\/?)(\w:))?([/\\].+)):\d+:\d+/);
        if (match) {
          const dir = `${match[5] ?? ""}${path9.dirname(match[6])}`;
          return url.pathToFileURL(path9.resolve(dir, filePath)).href;
        }
      }
      throw new Error(`Could not locate task file ${filePath}`);
    }
    function validate(expression) {
      try {
        validate$1(expression);
        return true;
      } catch (e) {
        return false;
      }
    }
    var validateDetailed = validateDetailed$1;
    var parse = parse$1;
    async function shutdown(timeout = 5e3) {
      const tasks2 = registry.all();
      const pending = [];
      for (const task of tasks2.values()) {
        const wait = new Promise((resolve6) => {
          const onSettled = () => {
            task.off("execution:finished", onSettled);
            task.off("execution:failed", onSettled);
            resolve6();
          };
          task.once("execution:finished", onSettled);
          task.once("execution:failed", onSettled);
        });
        const busy = task.isBusy();
        Promise.resolve(task.stop()).catch((error) => {
          inlineScheduledTask.logger.error(`Error stopping task "${task.name}" during shutdown: ${error?.message ?? error}`);
        });
        if (busy) {
          pending.push(wait);
        }
      }
      if (pending.length) {
        await Promise.race([
          Promise.allSettled(pending),
          new Promise((r) => setTimeout(r, timeout))
        ]);
      }
      for (const task of tasks2.values()) {
        Promise.resolve(task.destroy()).catch((error) => {
          inlineScheduledTask.logger.error(`Error destroying task "${task.name}" during shutdown: ${error?.message ?? error}`);
        });
      }
    }
    var getTasks = registry.all;
    var getTask = registry.get;
    var nodeCron = {
      schedule,
      createTask,
      validate,
      validateDetailed,
      parse,
      getTasks,
      getTask,
      setLogger: inlineScheduledTask.setLogger,
      setRunCoordinator: inlineScheduledTask.setRunCoordinator,
      shutdown
    };
    exports2.setLogger = inlineScheduledTask.setLogger;
    exports2.setRunCoordinator = inlineScheduledTask.setRunCoordinator;
    exports2.createTask = createTask;
    exports2.default = nodeCron;
    exports2.getTask = getTask;
    exports2.getTasks = getTasks;
    exports2.nodeCron = nodeCron;
    exports2.parse = parse;
    exports2.schedule = schedule;
    exports2.shutdown = shutdown;
    exports2.solvePath = solvePath;
    exports2.validate = validate;
    exports2.validateDetailed = validateDetailed;
  }
});

// node_modules/yazl/node_modules/buffer-crc32/dist/index.cjs
var require_dist = __commonJS({
  "node_modules/yazl/node_modules/buffer-crc32/dist/index.cjs"(exports2, module2) {
    "use strict";
    function getDefaultExportFromCjs(x) {
      return x && x.__esModule && Object.prototype.hasOwnProperty.call(x, "default") ? x["default"] : x;
    }
    var CRC_TABLE = new Int32Array([
      0,
      1996959894,
      3993919788,
      2567524794,
      124634137,
      1886057615,
      3915621685,
      2657392035,
      249268274,
      2044508324,
      3772115230,
      2547177864,
      162941995,
      2125561021,
      3887607047,
      2428444049,
      498536548,
      1789927666,
      4089016648,
      2227061214,
      450548861,
      1843258603,
      4107580753,
      2211677639,
      325883990,
      1684777152,
      4251122042,
      2321926636,
      335633487,
      1661365465,
      4195302755,
      2366115317,
      997073096,
      1281953886,
      3579855332,
      2724688242,
      1006888145,
      1258607687,
      3524101629,
      2768942443,
      901097722,
      1119000684,
      3686517206,
      2898065728,
      853044451,
      1172266101,
      3705015759,
      2882616665,
      651767980,
      1373503546,
      3369554304,
      3218104598,
      565507253,
      1454621731,
      3485111705,
      3099436303,
      671266974,
      1594198024,
      3322730930,
      2970347812,
      795835527,
      1483230225,
      3244367275,
      3060149565,
      1994146192,
      31158534,
      2563907772,
      4023717930,
      1907459465,
      112637215,
      2680153253,
      3904427059,
      2013776290,
      251722036,
      2517215374,
      3775830040,
      2137656763,
      141376813,
      2439277719,
      3865271297,
      1802195444,
      476864866,
      2238001368,
      4066508878,
      1812370925,
      453092731,
      2181625025,
      4111451223,
      1706088902,
      314042704,
      2344532202,
      4240017532,
      1658658271,
      366619977,
      2362670323,
      4224994405,
      1303535960,
      984961486,
      2747007092,
      3569037538,
      1256170817,
      1037604311,
      2765210733,
      3554079995,
      1131014506,
      879679996,
      2909243462,
      3663771856,
      1141124467,
      855842277,
      2852801631,
      3708648649,
      1342533948,
      654459306,
      3188396048,
      3373015174,
      1466479909,
      544179635,
      3110523913,
      3462522015,
      1591671054,
      702138776,
      2966460450,
      3352799412,
      1504918807,
      783551873,
      3082640443,
      3233442989,
      3988292384,
      2596254646,
      62317068,
      1957810842,
      3939845945,
      2647816111,
      81470997,
      1943803523,
      3814918930,
      2489596804,
      225274430,
      2053790376,
      3826175755,
      2466906013,
      167816743,
      2097651377,
      4027552580,
      2265490386,
      503444072,
      1762050814,
      4150417245,
      2154129355,
      426522225,
      1852507879,
      4275313526,
      2312317920,
      282753626,
      1742555852,
      4189708143,
      2394877945,
      397917763,
      1622183637,
      3604390888,
      2714866558,
      953729732,
      1340076626,
      3518719985,
      2797360999,
      1068828381,
      1219638859,
      3624741850,
      2936675148,
      906185462,
      1090812512,
      3747672003,
      2825379669,
      829329135,
      1181335161,
      3412177804,
      3160834842,
      628085408,
      1382605366,
      3423369109,
      3138078467,
      570562233,
      1426400815,
      3317316542,
      2998733608,
      733239954,
      1555261956,
      3268935591,
      3050360625,
      752459403,
      1541320221,
      2607071920,
      3965973030,
      1969922972,
      40735498,
      2617837225,
      3943577151,
      1913087877,
      83908371,
      2512341634,
      3803740692,
      2075208622,
      213261112,
      2463272603,
      3855990285,
      2094854071,
      198958881,
      2262029012,
      4057260610,
      1759359992,
      534414190,
      2176718541,
      4139329115,
      1873836001,
      414664567,
      2282248934,
      4279200368,
      1711684554,
      285281116,
      2405801727,
      4167216745,
      1634467795,
      376229701,
      2685067896,
      3608007406,
      1308918612,
      956543938,
      2808555105,
      3495958263,
      1231636301,
      1047427035,
      2932959818,
      3654703836,
      1088359270,
      936918e3,
      2847714899,
      3736837829,
      1202900863,
      817233897,
      3183342108,
      3401237130,
      1404277552,
      615818150,
      3134207493,
      3453421203,
      1423857449,
      601450431,
      3009837614,
      3294710456,
      1567103746,
      711928724,
      3020668471,
      3272380065,
      1510334235,
      755167117
    ]);
    function ensureBuffer(input) {
      if (Buffer.isBuffer(input)) {
        return input;
      }
      if (typeof input === "number") {
        return Buffer.alloc(input);
      } else if (typeof input === "string") {
        return Buffer.from(input);
      } else {
        throw new Error("input must be buffer, number, or string, received " + typeof input);
      }
    }
    function bufferizeInt(num) {
      const tmp = ensureBuffer(4);
      tmp.writeInt32BE(num, 0);
      return tmp;
    }
    function _crc32(buf, previous) {
      buf = ensureBuffer(buf);
      if (Buffer.isBuffer(previous)) {
        previous = previous.readUInt32BE(0);
      }
      let crc = ~~previous ^ -1;
      for (var n = 0; n < buf.length; n++) {
        crc = CRC_TABLE[(crc ^ buf[n]) & 255] ^ crc >>> 8;
      }
      return crc ^ -1;
    }
    function crc32() {
      return bufferizeInt(_crc32.apply(null, arguments));
    }
    crc32.signed = function() {
      return _crc32.apply(null, arguments);
    };
    crc32.unsigned = function() {
      return _crc32.apply(null, arguments) >>> 0;
    };
    var bufferCrc32 = crc32;
    var index = /* @__PURE__ */ getDefaultExportFromCjs(bufferCrc32);
    module2.exports = index;
  }
});

// node_modules/yazl/index.js
var require_yazl = __commonJS({
  "node_modules/yazl/index.js"(exports2) {
    var fs8 = require("fs");
    var Transform = require("stream").Transform;
    var PassThrough = require("stream").PassThrough;
    var zlib = require("zlib");
    var util = require("util");
    var EventEmitter = require("events").EventEmitter;
    var errorMonitor = require("events").errorMonitor;
    var crc32 = require_dist();
    exports2.ZipFile = ZipFile;
    exports2.dateToDosDateTime = dateToDosDateTime;
    util.inherits(ZipFile, EventEmitter);
    function ZipFile() {
      this.outputStream = new PassThrough();
      this.entries = [];
      this.outputStreamCursor = 0;
      this.ended = false;
      this.allDone = false;
      this.forceZip64Eocd = false;
      this.errored = false;
      this.on(errorMonitor, function() {
        this.errored = true;
      });
    }
    ZipFile.prototype.addFile = function(realPath, metadataPath, options) {
      var self = this;
      metadataPath = validateMetadataPath(metadataPath, false);
      if (options == null) options = {};
      if (shouldIgnoreAdding(self)) return;
      var entry = new Entry(metadataPath, false, options);
      self.entries.push(entry);
      fs8.stat(realPath, function(err, stats) {
        if (err) return self.emit("error", err);
        if (!stats.isFile()) return self.emit("error", new Error("not a file: " + realPath));
        entry.uncompressedSize = stats.size;
        if (options.mtime == null) entry.setLastModDate(stats.mtime);
        if (options.mode == null) entry.setFileAttributesMode(stats.mode);
        entry.setFileDataPumpFunction(function() {
          var readStream = fs8.createReadStream(realPath);
          entry.state = Entry.FILE_DATA_IN_PROGRESS;
          readStream.on("error", function(err2) {
            self.emit("error", err2);
          });
          pumpFileDataReadStream(self, entry, readStream);
        });
        pumpEntries(self);
      });
    };
    ZipFile.prototype.addReadStream = function(readStream, metadataPath, options) {
      this.addReadStreamLazy(metadataPath, options, function(cb) {
        cb(null, readStream);
      });
    };
    ZipFile.prototype.addReadStreamLazy = function(metadataPath, options, getReadStreamFunction) {
      var self = this;
      if (typeof options === "function") {
        getReadStreamFunction = options;
        options = null;
      }
      if (options == null) options = {};
      metadataPath = validateMetadataPath(metadataPath, false);
      if (shouldIgnoreAdding(self)) return;
      var entry = new Entry(metadataPath, false, options);
      self.entries.push(entry);
      entry.setFileDataPumpFunction(function() {
        entry.state = Entry.FILE_DATA_IN_PROGRESS;
        getReadStreamFunction(function(err, readStream) {
          if (err) return self.emit("error", err);
          pumpFileDataReadStream(self, entry, readStream);
        });
      });
      pumpEntries(self);
    };
    ZipFile.prototype.addBuffer = function(buffer, metadataPath, options) {
      var self = this;
      metadataPath = validateMetadataPath(metadataPath, false);
      if (buffer.length > 1073741823) throw new Error("buffer too large: " + buffer.length + " > 1073741823");
      if (options == null) options = {};
      if (options.size != null) throw new Error("options.size not allowed");
      if (shouldIgnoreAdding(self)) return;
      var entry = new Entry(metadataPath, false, options);
      entry.uncompressedSize = buffer.length;
      entry.crc32 = crc32.unsigned(buffer);
      entry.crcAndFileSizeKnown = true;
      self.entries.push(entry);
      if (entry.compressionLevel === 0) {
        setCompressedBuffer(buffer);
      } else {
        zlib.deflateRaw(buffer, { level: entry.compressionLevel }, function(err, compressedBuffer) {
          setCompressedBuffer(compressedBuffer);
        });
      }
      function setCompressedBuffer(compressedBuffer) {
        entry.compressedSize = compressedBuffer.length;
        entry.setFileDataPumpFunction(function() {
          writeToOutputStream(self, compressedBuffer);
          writeToOutputStream(self, entry.getDataDescriptor());
          entry.state = Entry.FILE_DATA_DONE;
          setImmediate(function() {
            pumpEntries(self);
          });
        });
        pumpEntries(self);
      }
    };
    ZipFile.prototype.addEmptyDirectory = function(metadataPath, options) {
      var self = this;
      metadataPath = validateMetadataPath(metadataPath, true);
      if (options == null) options = {};
      if (options.size != null) throw new Error("options.size not allowed");
      if (options.compress != null) throw new Error("options.compress not allowed");
      if (options.compressionLevel != null) throw new Error("options.compressionLevel not allowed");
      if (shouldIgnoreAdding(self)) return;
      var entry = new Entry(metadataPath, true, options);
      self.entries.push(entry);
      entry.setFileDataPumpFunction(function() {
        writeToOutputStream(self, entry.getDataDescriptor());
        entry.state = Entry.FILE_DATA_DONE;
        pumpEntries(self);
      });
      pumpEntries(self);
    };
    var eocdrSignatureBuffer = bufferFrom([80, 75, 5, 6]);
    ZipFile.prototype.end = function(options, calculatedTotalSizeCallback) {
      if (typeof options === "function") {
        calculatedTotalSizeCallback = options;
        options = null;
      }
      if (options == null) options = {};
      if (this.ended) return;
      this.ended = true;
      if (this.errored) return;
      this.calculatedTotalSizeCallback = calculatedTotalSizeCallback;
      this.forceZip64Eocd = !!options.forceZip64Format;
      if (options.comment) {
        if (typeof options.comment === "string") {
          this.comment = encodeCp437(options.comment);
        } else {
          this.comment = options.comment;
        }
        if (this.comment.length > 65535) throw new Error("comment is too large");
        if (bufferIncludes(this.comment, eocdrSignatureBuffer)) throw new Error("comment contains end of central directory record signature");
      } else {
        this.comment = EMPTY_BUFFER;
      }
      pumpEntries(this);
    };
    function writeToOutputStream(self, buffer) {
      self.outputStream.write(buffer);
      self.outputStreamCursor += buffer.length;
    }
    function pumpFileDataReadStream(self, entry, readStream) {
      var crc32Watcher = new Crc32Watcher();
      var uncompressedSizeCounter = new ByteCounter();
      var compressor = entry.compressionLevel !== 0 ? new zlib.DeflateRaw({ level: entry.compressionLevel }) : new PassThrough();
      var compressedSizeCounter = new ByteCounter();
      readStream.pipe(crc32Watcher).pipe(uncompressedSizeCounter).pipe(compressor).pipe(compressedSizeCounter).pipe(self.outputStream, { end: false });
      compressedSizeCounter.on("end", function() {
        entry.crc32 = crc32Watcher.crc32;
        if (entry.uncompressedSize == null) {
          entry.uncompressedSize = uncompressedSizeCounter.byteCount;
        } else {
          if (entry.uncompressedSize !== uncompressedSizeCounter.byteCount) return self.emit("error", new Error("file data stream has unexpected number of bytes"));
        }
        entry.compressedSize = compressedSizeCounter.byteCount;
        self.outputStreamCursor += entry.compressedSize;
        writeToOutputStream(self, entry.getDataDescriptor());
        entry.state = Entry.FILE_DATA_DONE;
        pumpEntries(self);
      });
    }
    function determineCompressionLevel(options) {
      if (options.compress != null && options.compressionLevel != null) {
        if (!!options.compress !== !!options.compressionLevel) throw new Error("conflicting settings for compress and compressionLevel");
      }
      if (options.compressionLevel != null) return options.compressionLevel;
      if (options.compress === false) return 0;
      return 6;
    }
    function pumpEntries(self) {
      if (self.allDone || self.errored) return;
      if (self.ended && self.calculatedTotalSizeCallback != null) {
        var calculatedTotalSize = calculateTotalSize(self);
        if (calculatedTotalSize != null) {
          self.calculatedTotalSizeCallback(calculatedTotalSize);
          self.calculatedTotalSizeCallback = null;
        }
      }
      var entry = getFirstNotDoneEntry();
      function getFirstNotDoneEntry() {
        for (var i = 0; i < self.entries.length; i++) {
          var entry2 = self.entries[i];
          if (entry2.state < Entry.FILE_DATA_DONE) return entry2;
        }
        return null;
      }
      if (entry != null) {
        if (entry.state < Entry.READY_TO_PUMP_FILE_DATA) return;
        if (entry.state === Entry.FILE_DATA_IN_PROGRESS) return;
        entry.relativeOffsetOfLocalHeader = self.outputStreamCursor;
        var localFileHeader = entry.getLocalFileHeader();
        writeToOutputStream(self, localFileHeader);
        entry.doFileDataPump();
      } else {
        if (self.ended) {
          self.offsetOfStartOfCentralDirectory = self.outputStreamCursor;
          self.entries.forEach(function(entry2) {
            var centralDirectoryRecord = entry2.getCentralDirectoryRecord();
            writeToOutputStream(self, centralDirectoryRecord);
          });
          writeToOutputStream(self, getEndOfCentralDirectoryRecord(self));
          self.outputStream.end();
          self.allDone = true;
        }
      }
    }
    function calculateTotalSize(self) {
      var pretendOutputCursor = 0;
      var centralDirectorySize = 0;
      for (var i = 0; i < self.entries.length; i++) {
        var entry = self.entries[i];
        if (entry.compressionLevel !== 0) return -1;
        if (entry.state >= Entry.READY_TO_PUMP_FILE_DATA) {
          if (entry.uncompressedSize == null) return -1;
        } else {
          if (entry.uncompressedSize == null) return null;
        }
        entry.relativeOffsetOfLocalHeader = pretendOutputCursor;
        var useZip64Format = entry.useZip64Format();
        pretendOutputCursor += LOCAL_FILE_HEADER_FIXED_SIZE + entry.utf8FileName.length;
        pretendOutputCursor += entry.uncompressedSize;
        if (!entry.crcAndFileSizeKnown) {
          if (useZip64Format) {
            pretendOutputCursor += ZIP64_DATA_DESCRIPTOR_SIZE;
          } else {
            pretendOutputCursor += DATA_DESCRIPTOR_SIZE;
          }
        }
        centralDirectorySize += CENTRAL_DIRECTORY_RECORD_FIXED_SIZE + entry.utf8FileName.length + entry.fileComment.length;
        if (!entry.forceDosTimestamp) {
          centralDirectorySize += INFO_ZIP_UNIVERSAL_TIMESTAMP_EXTRA_FIELD_SIZE;
        }
        if (useZip64Format) {
          centralDirectorySize += ZIP64_EXTENDED_INFORMATION_EXTRA_FIELD_SIZE;
        }
      }
      var endOfCentralDirectorySize = 0;
      if (self.forceZip64Eocd || self.entries.length >= 65535 || centralDirectorySize >= 65535 || pretendOutputCursor >= 4294967295) {
        endOfCentralDirectorySize += ZIP64_END_OF_CENTRAL_DIRECTORY_RECORD_SIZE + ZIP64_END_OF_CENTRAL_DIRECTORY_LOCATOR_SIZE;
      }
      endOfCentralDirectorySize += END_OF_CENTRAL_DIRECTORY_RECORD_SIZE + self.comment.length;
      return pretendOutputCursor + centralDirectorySize + endOfCentralDirectorySize;
    }
    function shouldIgnoreAdding(self) {
      if (self.ended) throw new Error("cannot add entries after calling end()");
      if (self.errored) return true;
      return false;
    }
    var ZIP64_END_OF_CENTRAL_DIRECTORY_RECORD_SIZE = 56;
    var ZIP64_END_OF_CENTRAL_DIRECTORY_LOCATOR_SIZE = 20;
    var END_OF_CENTRAL_DIRECTORY_RECORD_SIZE = 22;
    function getEndOfCentralDirectoryRecord(self, actuallyJustTellMeHowLongItWouldBe) {
      var needZip64Format = false;
      var normalEntriesLength = self.entries.length;
      if (self.forceZip64Eocd || self.entries.length >= 65535) {
        normalEntriesLength = 65535;
        needZip64Format = true;
      }
      var sizeOfCentralDirectory = self.outputStreamCursor - self.offsetOfStartOfCentralDirectory;
      var normalSizeOfCentralDirectory = sizeOfCentralDirectory;
      if (self.forceZip64Eocd || sizeOfCentralDirectory >= 4294967295) {
        normalSizeOfCentralDirectory = 4294967295;
        needZip64Format = true;
      }
      var normalOffsetOfStartOfCentralDirectory = self.offsetOfStartOfCentralDirectory;
      if (self.forceZip64Eocd || self.offsetOfStartOfCentralDirectory >= 4294967295) {
        normalOffsetOfStartOfCentralDirectory = 4294967295;
        needZip64Format = true;
      }
      if (actuallyJustTellMeHowLongItWouldBe) {
        if (needZip64Format) {
          return ZIP64_END_OF_CENTRAL_DIRECTORY_RECORD_SIZE + ZIP64_END_OF_CENTRAL_DIRECTORY_LOCATOR_SIZE + END_OF_CENTRAL_DIRECTORY_RECORD_SIZE;
        } else {
          return END_OF_CENTRAL_DIRECTORY_RECORD_SIZE;
        }
      }
      var eocdrBuffer = bufferAlloc(END_OF_CENTRAL_DIRECTORY_RECORD_SIZE + self.comment.length);
      eocdrBuffer.writeUInt32LE(101010256, 0);
      eocdrBuffer.writeUInt16LE(0, 4);
      eocdrBuffer.writeUInt16LE(0, 6);
      eocdrBuffer.writeUInt16LE(normalEntriesLength, 8);
      eocdrBuffer.writeUInt16LE(normalEntriesLength, 10);
      eocdrBuffer.writeUInt32LE(normalSizeOfCentralDirectory, 12);
      eocdrBuffer.writeUInt32LE(normalOffsetOfStartOfCentralDirectory, 16);
      eocdrBuffer.writeUInt16LE(self.comment.length, 20);
      self.comment.copy(eocdrBuffer, 22);
      if (!needZip64Format) return eocdrBuffer;
      var zip64EocdrBuffer = bufferAlloc(ZIP64_END_OF_CENTRAL_DIRECTORY_RECORD_SIZE);
      zip64EocdrBuffer.writeUInt32LE(101075792, 0);
      writeUInt64LE(zip64EocdrBuffer, ZIP64_END_OF_CENTRAL_DIRECTORY_RECORD_SIZE - 12, 4);
      zip64EocdrBuffer.writeUInt16LE(VERSION_MADE_BY, 12);
      zip64EocdrBuffer.writeUInt16LE(VERSION_NEEDED_TO_EXTRACT_ZIP64, 14);
      zip64EocdrBuffer.writeUInt32LE(0, 16);
      zip64EocdrBuffer.writeUInt32LE(0, 20);
      writeUInt64LE(zip64EocdrBuffer, self.entries.length, 24);
      writeUInt64LE(zip64EocdrBuffer, self.entries.length, 32);
      writeUInt64LE(zip64EocdrBuffer, sizeOfCentralDirectory, 40);
      writeUInt64LE(zip64EocdrBuffer, self.offsetOfStartOfCentralDirectory, 48);
      var zip64EocdlBuffer = bufferAlloc(ZIP64_END_OF_CENTRAL_DIRECTORY_LOCATOR_SIZE);
      zip64EocdlBuffer.writeUInt32LE(117853008, 0);
      zip64EocdlBuffer.writeUInt32LE(0, 4);
      writeUInt64LE(zip64EocdlBuffer, self.outputStreamCursor, 8);
      zip64EocdlBuffer.writeUInt32LE(1, 16);
      return Buffer.concat([
        zip64EocdrBuffer,
        zip64EocdlBuffer,
        eocdrBuffer
      ]);
    }
    function validateMetadataPath(metadataPath, isDirectory) {
      if (metadataPath === "") throw new Error("empty metadataPath");
      metadataPath = metadataPath.replace(/\\/g, "/");
      if (/^[a-zA-Z]:/.test(metadataPath) || /^\//.test(metadataPath)) throw new Error("absolute path: " + metadataPath);
      if (metadataPath.split("/").indexOf("..") !== -1) throw new Error("invalid relative path: " + metadataPath);
      var looksLikeDirectory = /\/$/.test(metadataPath);
      if (isDirectory) {
        if (!looksLikeDirectory) metadataPath += "/";
      } else {
        if (looksLikeDirectory) throw new Error("file path cannot end with '/': " + metadataPath);
      }
      return metadataPath;
    }
    var EMPTY_BUFFER = bufferAlloc(0);
    function Entry(metadataPath, isDirectory, options) {
      this.utf8FileName = bufferFrom(metadataPath);
      if (this.utf8FileName.length > 65535) throw new Error("utf8 file name too long. " + utf8FileName.length + " > 65535");
      this.isDirectory = isDirectory;
      this.state = Entry.WAITING_FOR_METADATA;
      this.setLastModDate(options.mtime != null ? options.mtime : /* @__PURE__ */ new Date());
      this.forceDosTimestamp = !!options.forceDosTimestamp;
      if (options.mode != null) {
        this.setFileAttributesMode(options.mode);
      } else {
        this.setFileAttributesMode(isDirectory ? 16893 : 33204);
      }
      if (isDirectory) {
        this.crcAndFileSizeKnown = true;
        this.crc32 = 0;
        this.uncompressedSize = 0;
        this.compressedSize = 0;
      } else {
        this.crcAndFileSizeKnown = false;
        this.crc32 = null;
        this.uncompressedSize = null;
        this.compressedSize = null;
        if (options.size != null) this.uncompressedSize = options.size;
      }
      if (isDirectory) {
        this.compressionLevel = 0;
      } else {
        this.compressionLevel = determineCompressionLevel(options);
      }
      this.forceZip64Format = !!options.forceZip64Format;
      if (options.fileComment) {
        if (typeof options.fileComment === "string") {
          this.fileComment = bufferFrom(options.fileComment, "utf-8");
        } else {
          this.fileComment = options.fileComment;
        }
        if (this.fileComment.length > 65535) throw new Error("fileComment is too large");
      } else {
        this.fileComment = EMPTY_BUFFER;
      }
    }
    Entry.WAITING_FOR_METADATA = 0;
    Entry.READY_TO_PUMP_FILE_DATA = 1;
    Entry.FILE_DATA_IN_PROGRESS = 2;
    Entry.FILE_DATA_DONE = 3;
    Entry.prototype.setLastModDate = function(date) {
      this.mtime = date;
      var dosDateTime = dateToDosDateTime(date);
      this.lastModFileTime = dosDateTime.time;
      this.lastModFileDate = dosDateTime.date;
    };
    Entry.prototype.setFileAttributesMode = function(mode) {
      if ((mode & 65535) !== mode) throw new Error("invalid mode. expected: 0 <= " + mode + " <= 65535");
      this.externalFileAttributes = mode << 16 >>> 0;
    };
    Entry.prototype.setFileDataPumpFunction = function(doFileDataPump) {
      this.doFileDataPump = doFileDataPump;
      this.state = Entry.READY_TO_PUMP_FILE_DATA;
    };
    Entry.prototype.useZip64Format = function() {
      return this.forceZip64Format || this.uncompressedSize != null && this.uncompressedSize > 4294967294 || this.compressedSize != null && this.compressedSize > 4294967294 || this.relativeOffsetOfLocalHeader != null && this.relativeOffsetOfLocalHeader > 4294967294;
    };
    var LOCAL_FILE_HEADER_FIXED_SIZE = 30;
    var VERSION_NEEDED_TO_EXTRACT_UTF8 = 20;
    var VERSION_NEEDED_TO_EXTRACT_ZIP64 = 45;
    var VERSION_MADE_BY = 3 << 8 | 63;
    var FILE_NAME_IS_UTF8 = 1 << 11;
    var UNKNOWN_CRC32_AND_FILE_SIZES = 1 << 3;
    Entry.prototype.getLocalFileHeader = function() {
      var crc322 = 0;
      var compressedSize = 0;
      var uncompressedSize = 0;
      if (this.crcAndFileSizeKnown) {
        crc322 = this.crc32;
        compressedSize = this.compressedSize;
        uncompressedSize = this.uncompressedSize;
      }
      var fixedSizeStuff = bufferAlloc(LOCAL_FILE_HEADER_FIXED_SIZE);
      var generalPurposeBitFlag = FILE_NAME_IS_UTF8;
      if (!this.crcAndFileSizeKnown) generalPurposeBitFlag |= UNKNOWN_CRC32_AND_FILE_SIZES;
      fixedSizeStuff.writeUInt32LE(67324752, 0);
      fixedSizeStuff.writeUInt16LE(VERSION_NEEDED_TO_EXTRACT_UTF8, 4);
      fixedSizeStuff.writeUInt16LE(generalPurposeBitFlag, 6);
      fixedSizeStuff.writeUInt16LE(this.getCompressionMethod(), 8);
      fixedSizeStuff.writeUInt16LE(this.lastModFileTime, 10);
      fixedSizeStuff.writeUInt16LE(this.lastModFileDate, 12);
      fixedSizeStuff.writeUInt32LE(crc322, 14);
      fixedSizeStuff.writeUInt32LE(compressedSize, 18);
      fixedSizeStuff.writeUInt32LE(uncompressedSize, 22);
      fixedSizeStuff.writeUInt16LE(this.utf8FileName.length, 26);
      fixedSizeStuff.writeUInt16LE(0, 28);
      return Buffer.concat([
        fixedSizeStuff,
        // file name (variable size)
        this.utf8FileName
        // extra field (variable size)
        // no extra fields
      ]);
    };
    var DATA_DESCRIPTOR_SIZE = 16;
    var ZIP64_DATA_DESCRIPTOR_SIZE = 24;
    Entry.prototype.getDataDescriptor = function() {
      if (this.crcAndFileSizeKnown) {
        return EMPTY_BUFFER;
      }
      if (!this.useZip64Format()) {
        var buffer = bufferAlloc(DATA_DESCRIPTOR_SIZE);
        buffer.writeUInt32LE(134695760, 0);
        buffer.writeUInt32LE(this.crc32, 4);
        buffer.writeUInt32LE(this.compressedSize, 8);
        buffer.writeUInt32LE(this.uncompressedSize, 12);
        return buffer;
      } else {
        var buffer = bufferAlloc(ZIP64_DATA_DESCRIPTOR_SIZE);
        buffer.writeUInt32LE(134695760, 0);
        buffer.writeUInt32LE(this.crc32, 4);
        writeUInt64LE(buffer, this.compressedSize, 8);
        writeUInt64LE(buffer, this.uncompressedSize, 16);
        return buffer;
      }
    };
    var CENTRAL_DIRECTORY_RECORD_FIXED_SIZE = 46;
    var INFO_ZIP_UNIVERSAL_TIMESTAMP_EXTRA_FIELD_SIZE = 9;
    var ZIP64_EXTENDED_INFORMATION_EXTRA_FIELD_SIZE = 28;
    Entry.prototype.getCentralDirectoryRecord = function() {
      var fixedSizeStuff = bufferAlloc(CENTRAL_DIRECTORY_RECORD_FIXED_SIZE);
      var generalPurposeBitFlag = FILE_NAME_IS_UTF8;
      if (!this.crcAndFileSizeKnown) generalPurposeBitFlag |= UNKNOWN_CRC32_AND_FILE_SIZES;
      var izutefBuffer = EMPTY_BUFFER;
      if (!this.forceDosTimestamp) {
        izutefBuffer = bufferAlloc(INFO_ZIP_UNIVERSAL_TIMESTAMP_EXTRA_FIELD_SIZE);
        izutefBuffer.writeUInt16LE(21589, 0);
        izutefBuffer.writeUInt16LE(INFO_ZIP_UNIVERSAL_TIMESTAMP_EXTRA_FIELD_SIZE - 4, 2);
        var EB_UT_FL_MTIME = 1 << 0;
        var EB_UT_FL_ATIME = 1 << 1;
        izutefBuffer.writeUInt8(EB_UT_FL_MTIME | EB_UT_FL_ATIME, 4);
        var timestamp = Math.floor(this.mtime.getTime() / 1e3);
        if (timestamp < -2147483648) timestamp = -2147483648;
        if (timestamp > 2147483647) timestamp = 2147483647;
        izutefBuffer.writeUInt32LE(timestamp, 5);
      }
      var normalCompressedSize = this.compressedSize;
      var normalUncompressedSize = this.uncompressedSize;
      var normalRelativeOffsetOfLocalHeader = this.relativeOffsetOfLocalHeader;
      var versionNeededToExtract = VERSION_NEEDED_TO_EXTRACT_UTF8;
      var zeiefBuffer = EMPTY_BUFFER;
      if (this.useZip64Format()) {
        normalCompressedSize = 4294967295;
        normalUncompressedSize = 4294967295;
        normalRelativeOffsetOfLocalHeader = 4294967295;
        versionNeededToExtract = VERSION_NEEDED_TO_EXTRACT_ZIP64;
        zeiefBuffer = bufferAlloc(ZIP64_EXTENDED_INFORMATION_EXTRA_FIELD_SIZE);
        zeiefBuffer.writeUInt16LE(1, 0);
        zeiefBuffer.writeUInt16LE(ZIP64_EXTENDED_INFORMATION_EXTRA_FIELD_SIZE - 4, 2);
        writeUInt64LE(zeiefBuffer, this.uncompressedSize, 4);
        writeUInt64LE(zeiefBuffer, this.compressedSize, 12);
        writeUInt64LE(zeiefBuffer, this.relativeOffsetOfLocalHeader, 20);
      }
      fixedSizeStuff.writeUInt32LE(33639248, 0);
      fixedSizeStuff.writeUInt16LE(VERSION_MADE_BY, 4);
      fixedSizeStuff.writeUInt16LE(versionNeededToExtract, 6);
      fixedSizeStuff.writeUInt16LE(generalPurposeBitFlag, 8);
      fixedSizeStuff.writeUInt16LE(this.getCompressionMethod(), 10);
      fixedSizeStuff.writeUInt16LE(this.lastModFileTime, 12);
      fixedSizeStuff.writeUInt16LE(this.lastModFileDate, 14);
      fixedSizeStuff.writeUInt32LE(this.crc32, 16);
      fixedSizeStuff.writeUInt32LE(normalCompressedSize, 20);
      fixedSizeStuff.writeUInt32LE(normalUncompressedSize, 24);
      fixedSizeStuff.writeUInt16LE(this.utf8FileName.length, 28);
      fixedSizeStuff.writeUInt16LE(izutefBuffer.length + zeiefBuffer.length, 30);
      fixedSizeStuff.writeUInt16LE(this.fileComment.length, 32);
      fixedSizeStuff.writeUInt16LE(0, 34);
      fixedSizeStuff.writeUInt16LE(0, 36);
      fixedSizeStuff.writeUInt32LE(this.externalFileAttributes, 38);
      fixedSizeStuff.writeUInt32LE(normalRelativeOffsetOfLocalHeader, 42);
      return Buffer.concat([
        fixedSizeStuff,
        // file name (variable size)
        this.utf8FileName,
        // extra field (variable size)
        izutefBuffer,
        zeiefBuffer,
        // file comment (variable size)
        this.fileComment
      ]);
    };
    Entry.prototype.getCompressionMethod = function() {
      var NO_COMPRESSION = 0;
      var DEFLATE_COMPRESSION = 8;
      return this.compressionLevel === 0 ? NO_COMPRESSION : DEFLATE_COMPRESSION;
    };
    var minDosDate = new Date(1980, 0, 1);
    var maxDosDate = new Date(2107, 11, 31, 23, 59, 58);
    function dateToDosDateTime(jsDate) {
      if (jsDate < minDosDate) jsDate = minDosDate;
      else if (jsDate > maxDosDate) jsDate = maxDosDate;
      var date = 0;
      date |= jsDate.getDate() & 31;
      date |= (jsDate.getMonth() + 1 & 15) << 5;
      date |= (jsDate.getFullYear() - 1980 & 127) << 9;
      var time = 0;
      time |= Math.floor(jsDate.getSeconds() / 2);
      time |= (jsDate.getMinutes() & 63) << 5;
      time |= (jsDate.getHours() & 31) << 11;
      return { date, time };
    }
    function writeUInt64LE(buffer, n, offset) {
      var high = Math.floor(n / 4294967296);
      var low = n % 4294967296;
      buffer.writeUInt32LE(low, offset);
      buffer.writeUInt32LE(high, offset + 4);
    }
    util.inherits(ByteCounter, Transform);
    function ByteCounter(options) {
      Transform.call(this, options);
      this.byteCount = 0;
    }
    ByteCounter.prototype._transform = function(chunk, encoding, cb) {
      this.byteCount += chunk.length;
      cb(null, chunk);
    };
    util.inherits(Crc32Watcher, Transform);
    function Crc32Watcher(options) {
      Transform.call(this, options);
      this.crc32 = 0;
    }
    Crc32Watcher.prototype._transform = function(chunk, encoding, cb) {
      this.crc32 = crc32.unsigned(chunk, this.crc32);
      cb(null, chunk);
    };
    var cp437 = "\0\u263A\u263B\u2665\u2666\u2663\u2660\u2022\u25D8\u25CB\u25D9\u2642\u2640\u266A\u266B\u263C\u25BA\u25C4\u2195\u203C\xB6\xA7\u25AC\u21A8\u2191\u2193\u2192\u2190\u221F\u2194\u25B2\u25BC !\"#$%&'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~\u2302\xC7\xFC\xE9\xE2\xE4\xE0\xE5\xE7\xEA\xEB\xE8\xEF\xEE\xEC\xC4\xC5\xC9\xE6\xC6\xF4\xF6\xF2\xFB\xF9\xFF\xD6\xDC\xA2\xA3\xA5\u20A7\u0192\xE1\xED\xF3\xFA\xF1\xD1\xAA\xBA\xBF\u2310\xAC\xBD\xBC\xA1\xAB\xBB\u2591\u2592\u2593\u2502\u2524\u2561\u2562\u2556\u2555\u2563\u2551\u2557\u255D\u255C\u255B\u2510\u2514\u2534\u252C\u251C\u2500\u253C\u255E\u255F\u255A\u2554\u2569\u2566\u2560\u2550\u256C\u2567\u2568\u2564\u2565\u2559\u2558\u2552\u2553\u256B\u256A\u2518\u250C\u2588\u2584\u258C\u2590\u2580\u03B1\xDF\u0393\u03C0\u03A3\u03C3\xB5\u03C4\u03A6\u0398\u03A9\u03B4\u221E\u03C6\u03B5\u2229\u2261\xB1\u2265\u2264\u2320\u2321\xF7\u2248\xB0\u2219\xB7\u221A\u207F\xB2\u25A0\xA0";
    if (cp437.length !== 256) throw new Error("assertion failure");
    var reverseCp437 = null;
    function encodeCp437(string) {
      if (/^[\x20-\x7e]*$/.test(string)) {
        return bufferFrom(string, "utf-8");
      }
      if (reverseCp437 == null) {
        reverseCp437 = {};
        for (var i = 0; i < cp437.length; i++) {
          reverseCp437[cp437[i]] = i;
        }
      }
      var result = bufferAlloc(string.length);
      for (var i = 0; i < string.length; i++) {
        var b = reverseCp437[string[i]];
        if (b == null) throw new Error("character not encodable in CP437: " + JSON.stringify(string[i]));
        result[i] = b;
      }
      return result;
    }
    function bufferAlloc(size) {
      bufferAlloc = modern;
      try {
        return bufferAlloc(size);
      } catch (e) {
        bufferAlloc = legacy;
        return bufferAlloc(size);
      }
      function modern(size2) {
        return Buffer.allocUnsafe(size2);
      }
      function legacy(size2) {
        return new Buffer(size2);
      }
    }
    function bufferFrom(something, encoding) {
      bufferFrom = modern;
      try {
        return bufferFrom(something, encoding);
      } catch (e) {
        bufferFrom = legacy;
        return bufferFrom(something, encoding);
      }
      function modern(something2, encoding2) {
        return Buffer.from(something2, encoding2);
      }
      function legacy(something2, encoding2) {
        return new Buffer(something2, encoding2);
      }
    }
    function bufferIncludes(buffer, content) {
      bufferIncludes = modern;
      try {
        return bufferIncludes(buffer, content);
      } catch (e) {
        bufferIncludes = legacy;
        return bufferIncludes(buffer, content);
      }
      function modern(buffer2, content2) {
        return buffer2.includes(content2);
      }
      function legacy(buffer2, content2) {
        for (var i = 0; i <= buffer2.length - content2.length; i++) {
          for (var j = 0; ; j++) {
            if (j === content2.length) return true;
            if (buffer2[i + j] !== content2[j]) break;
          }
        }
        return false;
      }
    }
  }
});

// node_modules/pbf/index.js
var pbf_exports = {};
__export(pbf_exports, {
  default: () => Pbf
});
function readVarintRemainder(l, s, p) {
  const buf = p.buf;
  let h, b;
  b = buf[p.pos++];
  h = (b & 112) >> 4;
  if (b < 128) return toNum(l, h, s);
  b = buf[p.pos++];
  h |= (b & 127) << 3;
  if (b < 128) return toNum(l, h, s);
  b = buf[p.pos++];
  h |= (b & 127) << 10;
  if (b < 128) return toNum(l, h, s);
  b = buf[p.pos++];
  h |= (b & 127) << 17;
  if (b < 128) return toNum(l, h, s);
  b = buf[p.pos++];
  h |= (b & 127) << 24;
  if (b < 128) return toNum(l, h, s);
  b = buf[p.pos++];
  h |= (b & 1) << 31;
  if (b < 128) return toNum(l, h, s);
  throw new Error("Expected varint not more than 10 bytes");
}
function toNum(low, high, isSigned) {
  return isSigned ? high * 4294967296 + (low >>> 0) : (high >>> 0) * 4294967296 + (low >>> 0);
}
function writeBigVarint(val, pbf) {
  let low, high;
  if (val >= 0) {
    low = val % 4294967296 | 0;
    high = val / 4294967296 | 0;
  } else {
    low = ~(-val % 4294967296);
    high = ~(-val / 4294967296);
    if (low ^ 4294967295) {
      low = low + 1 | 0;
    } else {
      low = 0;
      high = high + 1 | 0;
    }
  }
  if (val >= 18446744073709552e3 || val < -18446744073709552e3) {
    throw new Error("Given varint doesn't fit into 10 bytes");
  }
  pbf.realloc(10);
  writeBigVarintLow(low, high, pbf);
  writeBigVarintHigh(high, pbf);
}
function writeBigVarintLow(low, high, pbf) {
  pbf.buf[pbf.pos++] = low & 127 | 128;
  low >>>= 7;
  pbf.buf[pbf.pos++] = low & 127 | 128;
  low >>>= 7;
  pbf.buf[pbf.pos++] = low & 127 | 128;
  low >>>= 7;
  pbf.buf[pbf.pos++] = low & 127 | 128;
  low >>>= 7;
  pbf.buf[pbf.pos] = low & 127;
}
function writeBigVarintHigh(high, pbf) {
  const lsb = (high & 7) << 4;
  pbf.buf[pbf.pos++] |= lsb | ((high >>>= 3) ? 128 : 0);
  if (!high) return;
  pbf.buf[pbf.pos++] = high & 127 | ((high >>>= 7) ? 128 : 0);
  if (!high) return;
  pbf.buf[pbf.pos++] = high & 127 | ((high >>>= 7) ? 128 : 0);
  if (!high) return;
  pbf.buf[pbf.pos++] = high & 127 | ((high >>>= 7) ? 128 : 0);
  if (!high) return;
  pbf.buf[pbf.pos++] = high & 127 | ((high >>>= 7) ? 128 : 0);
  if (!high) return;
  pbf.buf[pbf.pos++] = high & 127;
}
function makeRoomForExtraLength(startPos, len, pbf) {
  const extraLen = len <= 16383 ? 1 : len <= 2097151 ? 2 : len <= 268435455 ? 3 : Math.floor(Math.log(len) / (Math.LN2 * 7));
  pbf.realloc(extraLen);
  for (let i = pbf.pos - 1; i >= startPos; i--) pbf.buf[i + extraLen] = pbf.buf[i];
}
function writePackedVarint(arr, pbf) {
  for (let i = 0; i < arr.length; i++) pbf.writeVarint(arr[i]);
}
function writePackedSVarint(arr, pbf) {
  for (let i = 0; i < arr.length; i++) pbf.writeSVarint(arr[i]);
}
function writePackedFloat(arr, pbf) {
  for (let i = 0; i < arr.length; i++) pbf.writeFloat(arr[i]);
}
function writePackedDouble(arr, pbf) {
  for (let i = 0; i < arr.length; i++) pbf.writeDouble(arr[i]);
}
function writePackedBoolean(arr, pbf) {
  for (let i = 0; i < arr.length; i++) pbf.writeBoolean(arr[i]);
}
function writePackedFixed32(arr, pbf) {
  for (let i = 0; i < arr.length; i++) pbf.writeFixed32(arr[i]);
}
function writePackedSFixed32(arr, pbf) {
  for (let i = 0; i < arr.length; i++) pbf.writeSFixed32(arr[i]);
}
function writePackedFixed64(arr, pbf) {
  for (let i = 0; i < arr.length; i++) pbf.writeFixed64(arr[i]);
}
function writePackedSFixed64(arr, pbf) {
  for (let i = 0; i < arr.length; i++) pbf.writeSFixed64(arr[i]);
}
function readUtf8(buf, pos, end) {
  let str = "";
  let i = pos;
  while (i < end) {
    const b0 = buf[i];
    let c = null;
    let bytesPerSequence = b0 > 239 ? 4 : b0 > 223 ? 3 : b0 > 191 ? 2 : 1;
    if (i + bytesPerSequence > end) break;
    let b1, b2, b3;
    if (bytesPerSequence === 1) {
      if (b0 < 128) {
        c = b0;
      }
    } else if (bytesPerSequence === 2) {
      b1 = buf[i + 1];
      if ((b1 & 192) === 128) {
        c = (b0 & 31) << 6 | b1 & 63;
        if (c <= 127) {
          c = null;
        }
      }
    } else if (bytesPerSequence === 3) {
      b1 = buf[i + 1];
      b2 = buf[i + 2];
      if ((b1 & 192) === 128 && (b2 & 192) === 128) {
        c = (b0 & 15) << 12 | (b1 & 63) << 6 | b2 & 63;
        if (c <= 2047 || c >= 55296 && c <= 57343) {
          c = null;
        }
      }
    } else if (bytesPerSequence === 4) {
      b1 = buf[i + 1];
      b2 = buf[i + 2];
      b3 = buf[i + 3];
      if ((b1 & 192) === 128 && (b2 & 192) === 128 && (b3 & 192) === 128) {
        c = (b0 & 15) << 18 | (b1 & 63) << 12 | (b2 & 63) << 6 | b3 & 63;
        if (c <= 65535 || c >= 1114112) {
          c = null;
        }
      }
    }
    if (c === null) {
      c = 65533;
      bytesPerSequence = 1;
    } else if (c > 65535) {
      c -= 65536;
      str += String.fromCharCode(c >>> 10 & 1023 | 55296);
      c = 56320 | c & 1023;
    }
    str += String.fromCharCode(c);
    i += bytesPerSequence;
  }
  return str;
}
function writeUtf8(buf, str, pos) {
  for (let i = 0, c, lead; i < str.length; i++) {
    c = str.charCodeAt(i);
    if (c > 55295 && c < 57344) {
      if (lead) {
        if (c < 56320) {
          buf[pos++] = 239;
          buf[pos++] = 191;
          buf[pos++] = 189;
          lead = c;
          continue;
        } else {
          c = lead - 55296 << 10 | c - 56320 | 65536;
          lead = null;
        }
      } else {
        if (c > 56319 || i + 1 === str.length) {
          buf[pos++] = 239;
          buf[pos++] = 191;
          buf[pos++] = 189;
        } else {
          lead = c;
        }
        continue;
      }
    } else if (lead) {
      buf[pos++] = 239;
      buf[pos++] = 191;
      buf[pos++] = 189;
      lead = null;
    }
    if (c < 128) {
      buf[pos++] = c;
    } else {
      if (c < 2048) {
        buf[pos++] = c >> 6 | 192;
      } else {
        if (c < 65536) {
          buf[pos++] = c >> 12 | 224;
        } else {
          buf[pos++] = c >> 18 | 240;
          buf[pos++] = c >> 12 & 63 | 128;
        }
        buf[pos++] = c >> 6 & 63 | 128;
      }
      buf[pos++] = c & 63 | 128;
    }
  }
  return pos;
}
var SHIFT_LEFT_32, SHIFT_RIGHT_32, TEXT_DECODER_MIN_LENGTH, utf8TextDecoder, PBF_VARINT, PBF_FIXED64, PBF_BYTES, PBF_FIXED32, Pbf;
var init_pbf = __esm({
  "node_modules/pbf/index.js"() {
    SHIFT_LEFT_32 = (1 << 16) * (1 << 16);
    SHIFT_RIGHT_32 = 1 / SHIFT_LEFT_32;
    TEXT_DECODER_MIN_LENGTH = 12;
    utf8TextDecoder = typeof TextDecoder === "undefined" ? null : new TextDecoder("utf-8");
    PBF_VARINT = 0;
    PBF_FIXED64 = 1;
    PBF_BYTES = 2;
    PBF_FIXED32 = 5;
    Pbf = class {
      /**
       * @param {Uint8Array | ArrayBuffer} [buf]
       */
      constructor(buf = new Uint8Array(16)) {
        this.buf = ArrayBuffer.isView(buf) ? buf : new Uint8Array(buf);
        this.dataView = new DataView(this.buf.buffer);
        this.pos = 0;
        this.type = 0;
        this.length = this.buf.length;
      }
      // === READING =================================================================
      /**
       * @template T
       * @param {(tag: number, result: T, pbf: Pbf) => void} readField
       * @param {T} result
       * @param {number} [end]
       */
      readFields(readField, result, end = this.length) {
        while (this.pos < end) {
          const val = this.readVarint(), tag = val >> 3, startPos = this.pos;
          this.type = val & 7;
          readField(tag, result, this);
          if (this.pos === startPos) this.skip(val);
        }
        return result;
      }
      /**
       * @template T
       * @param {(tag: number, result: T, pbf: Pbf) => void} readField
       * @param {T} result
       */
      readMessage(readField, result) {
        return this.readFields(readField, result, this.readVarint() + this.pos);
      }
      readFixed32() {
        const val = this.dataView.getUint32(this.pos, true);
        this.pos += 4;
        return val;
      }
      readSFixed32() {
        const val = this.dataView.getInt32(this.pos, true);
        this.pos += 4;
        return val;
      }
      // 64-bit int handling is based on github.com/dpw/node-buffer-more-ints (MIT-licensed)
      readFixed64() {
        const val = this.dataView.getUint32(this.pos, true) + this.dataView.getUint32(this.pos + 4, true) * SHIFT_LEFT_32;
        this.pos += 8;
        return val;
      }
      readSFixed64() {
        const val = this.dataView.getUint32(this.pos, true) + this.dataView.getInt32(this.pos + 4, true) * SHIFT_LEFT_32;
        this.pos += 8;
        return val;
      }
      readFloat() {
        const val = this.dataView.getFloat32(this.pos, true);
        this.pos += 4;
        return val;
      }
      readDouble() {
        const val = this.dataView.getFloat64(this.pos, true);
        this.pos += 8;
        return val;
      }
      /**
       * @param {boolean} [isSigned]
       */
      readVarint(isSigned) {
        const buf = this.buf;
        let val, b;
        b = buf[this.pos++];
        val = b & 127;
        if (b < 128) return val;
        b = buf[this.pos++];
        val |= (b & 127) << 7;
        if (b < 128) return val;
        b = buf[this.pos++];
        val |= (b & 127) << 14;
        if (b < 128) return val;
        b = buf[this.pos++];
        val |= (b & 127) << 21;
        if (b < 128) return val;
        b = buf[this.pos];
        val |= (b & 15) << 28;
        return readVarintRemainder(val, isSigned, this);
      }
      readVarint64() {
        return this.readVarint(true);
      }
      readSVarint() {
        const num = this.readVarint();
        return num % 2 === 1 ? (num + 1) / -2 : num / 2;
      }
      readBoolean() {
        return Boolean(this.readVarint());
      }
      readString() {
        const end = this.readVarint() + this.pos;
        const pos = this.pos;
        this.pos = end;
        if (end - pos >= TEXT_DECODER_MIN_LENGTH && utf8TextDecoder) {
          return utf8TextDecoder.decode(this.buf.subarray(pos, end));
        }
        return readUtf8(this.buf, pos, end);
      }
      readBytes() {
        const end = this.readVarint() + this.pos, buffer = this.buf.subarray(this.pos, end);
        this.pos = end;
        return buffer;
      }
      // verbose for performance reasons; doesn't affect gzipped size
      /**
       * @param {number[]} [arr]
       * @param {boolean} [isSigned]
       */
      readPackedVarint(arr = [], isSigned) {
        const end = this.readPackedEnd();
        while (this.pos < end) arr.push(this.readVarint(isSigned));
        return arr;
      }
      /** @param {number[]} [arr] */
      readPackedSVarint(arr = []) {
        const end = this.readPackedEnd();
        while (this.pos < end) arr.push(this.readSVarint());
        return arr;
      }
      /** @param {boolean[]} [arr] */
      readPackedBoolean(arr = []) {
        const end = this.readPackedEnd();
        while (this.pos < end) arr.push(this.readBoolean());
        return arr;
      }
      /** @param {number[]} [arr] */
      readPackedFloat(arr = []) {
        const end = this.readPackedEnd();
        while (this.pos < end) arr.push(this.readFloat());
        return arr;
      }
      /** @param {number[]} [arr] */
      readPackedDouble(arr = []) {
        const end = this.readPackedEnd();
        while (this.pos < end) arr.push(this.readDouble());
        return arr;
      }
      /** @param {number[]} [arr] */
      readPackedFixed32(arr = []) {
        const end = this.readPackedEnd();
        while (this.pos < end) arr.push(this.readFixed32());
        return arr;
      }
      /** @param {number[]} [arr] */
      readPackedSFixed32(arr = []) {
        const end = this.readPackedEnd();
        while (this.pos < end) arr.push(this.readSFixed32());
        return arr;
      }
      /** @param {number[]} [arr] */
      readPackedFixed64(arr = []) {
        const end = this.readPackedEnd();
        while (this.pos < end) arr.push(this.readFixed64());
        return arr;
      }
      /** @param {number[]} [arr] */
      readPackedSFixed64(arr = []) {
        const end = this.readPackedEnd();
        while (this.pos < end) arr.push(this.readSFixed64());
        return arr;
      }
      readPackedEnd() {
        return this.type === PBF_BYTES ? this.readVarint() + this.pos : this.pos + 1;
      }
      /** @param {number} val */
      skip(val) {
        const type = val & 7;
        if (type === PBF_VARINT) while (this.buf[this.pos++] > 127) {
        }
        else if (type === PBF_BYTES) this.pos = this.readVarint() + this.pos;
        else if (type === PBF_FIXED32) this.pos += 4;
        else if (type === PBF_FIXED64) this.pos += 8;
        else throw new Error(`Unimplemented type: ${type}`);
      }
      // === WRITING =================================================================
      /**
       * @param {number} tag
       * @param {number} type
       */
      writeTag(tag, type) {
        this.writeVarint(tag << 3 | type);
      }
      /** @param {number} min */
      realloc(min) {
        let length = this.length || 16;
        while (length < this.pos + min) length *= 2;
        if (length !== this.length) {
          const buf = new Uint8Array(length);
          buf.set(this.buf);
          this.buf = buf;
          this.dataView = new DataView(buf.buffer);
          this.length = length;
        }
      }
      finish() {
        this.length = this.pos;
        this.pos = 0;
        return this.buf.subarray(0, this.length);
      }
      /** @param {number} val */
      writeFixed32(val) {
        this.realloc(4);
        this.dataView.setInt32(this.pos, val, true);
        this.pos += 4;
      }
      /** @param {number} val */
      writeSFixed32(val) {
        this.realloc(4);
        this.dataView.setInt32(this.pos, val, true);
        this.pos += 4;
      }
      /** @param {number} val */
      writeFixed64(val) {
        this.realloc(8);
        this.dataView.setInt32(this.pos, val & -1, true);
        this.dataView.setInt32(this.pos + 4, Math.floor(val * SHIFT_RIGHT_32), true);
        this.pos += 8;
      }
      /** @param {number} val */
      writeSFixed64(val) {
        this.realloc(8);
        this.dataView.setInt32(this.pos, val & -1, true);
        this.dataView.setInt32(this.pos + 4, Math.floor(val * SHIFT_RIGHT_32), true);
        this.pos += 8;
      }
      /** @param {number} val */
      writeVarint(val) {
        val = +val || 0;
        if (val > 268435455 || val < 0) {
          writeBigVarint(val, this);
          return;
        }
        this.realloc(4);
        this.buf[this.pos++] = val & 127 | (val > 127 ? 128 : 0);
        if (val <= 127) return;
        this.buf[this.pos++] = (val >>>= 7) & 127 | (val > 127 ? 128 : 0);
        if (val <= 127) return;
        this.buf[this.pos++] = (val >>>= 7) & 127 | (val > 127 ? 128 : 0);
        if (val <= 127) return;
        this.buf[this.pos++] = val >>> 7 & 127;
      }
      /** @param {number} val */
      writeSVarint(val) {
        this.writeVarint(val < 0 ? -val * 2 - 1 : val * 2);
      }
      /** @param {boolean} val */
      writeBoolean(val) {
        this.writeVarint(+val);
      }
      /** @param {string} str */
      writeString(str) {
        str = String(str);
        this.realloc(str.length * 4);
        this.pos++;
        const startPos = this.pos;
        this.pos = writeUtf8(this.buf, str, this.pos);
        const len = this.pos - startPos;
        if (len >= 128) makeRoomForExtraLength(startPos, len, this);
        this.pos = startPos - 1;
        this.writeVarint(len);
        this.pos += len;
      }
      /** @param {number} val */
      writeFloat(val) {
        this.realloc(4);
        this.dataView.setFloat32(this.pos, val, true);
        this.pos += 4;
      }
      /** @param {number} val */
      writeDouble(val) {
        this.realloc(8);
        this.dataView.setFloat64(this.pos, val, true);
        this.pos += 8;
      }
      /** @param {Uint8Array} buffer */
      writeBytes(buffer) {
        const len = buffer.length;
        this.writeVarint(len);
        this.realloc(len);
        for (let i = 0; i < len; i++) this.buf[this.pos++] = buffer[i];
      }
      /**
       * @template T
       * @param {(obj: T, pbf: Pbf) => void} fn
       * @param {T} obj
       */
      writeRawMessage(fn, obj) {
        this.pos++;
        const startPos = this.pos;
        fn(obj, this);
        const len = this.pos - startPos;
        if (len >= 128) makeRoomForExtraLength(startPos, len, this);
        this.pos = startPos - 1;
        this.writeVarint(len);
        this.pos += len;
      }
      /**
       * @template T
       * @param {number} tag
       * @param {(obj: T, pbf: Pbf) => void} fn
       * @param {T} obj
       */
      writeMessage(tag, fn, obj) {
        this.writeTag(tag, PBF_BYTES);
        this.writeRawMessage(fn, obj);
      }
      /**
       * @param {number} tag
       * @param {number[]} arr
       */
      writePackedVarint(tag, arr) {
        if (arr.length) this.writeMessage(tag, writePackedVarint, arr);
      }
      /**
       * @param {number} tag
       * @param {number[]} arr
       */
      writePackedSVarint(tag, arr) {
        if (arr.length) this.writeMessage(tag, writePackedSVarint, arr);
      }
      /**
       * @param {number} tag
       * @param {boolean[]} arr
       */
      writePackedBoolean(tag, arr) {
        if (arr.length) this.writeMessage(tag, writePackedBoolean, arr);
      }
      /**
       * @param {number} tag
       * @param {number[]} arr
       */
      writePackedFloat(tag, arr) {
        if (arr.length) this.writeMessage(tag, writePackedFloat, arr);
      }
      /**
       * @param {number} tag
       * @param {number[]} arr
       */
      writePackedDouble(tag, arr) {
        if (arr.length) this.writeMessage(tag, writePackedDouble, arr);
      }
      /**
       * @param {number} tag
       * @param {number[]} arr
       */
      writePackedFixed32(tag, arr) {
        if (arr.length) this.writeMessage(tag, writePackedFixed32, arr);
      }
      /**
       * @param {number} tag
       * @param {number[]} arr
       */
      writePackedSFixed32(tag, arr) {
        if (arr.length) this.writeMessage(tag, writePackedSFixed32, arr);
      }
      /**
       * @param {number} tag
       * @param {number[]} arr
       */
      writePackedFixed64(tag, arr) {
        if (arr.length) this.writeMessage(tag, writePackedFixed64, arr);
      }
      /**
       * @param {number} tag
       * @param {number[]} arr
       */
      writePackedSFixed64(tag, arr) {
        if (arr.length) this.writeMessage(tag, writePackedSFixed64, arr);
      }
      /**
       * @param {number} tag
       * @param {Uint8Array} buffer
       */
      writeBytesField(tag, buffer) {
        this.writeTag(tag, PBF_BYTES);
        this.writeBytes(buffer);
      }
      /**
       * @param {number} tag
       * @param {number} val
       */
      writeFixed32Field(tag, val) {
        this.writeTag(tag, PBF_FIXED32);
        this.writeFixed32(val);
      }
      /**
       * @param {number} tag
       * @param {number} val
       */
      writeSFixed32Field(tag, val) {
        this.writeTag(tag, PBF_FIXED32);
        this.writeSFixed32(val);
      }
      /**
       * @param {number} tag
       * @param {number} val
       */
      writeFixed64Field(tag, val) {
        this.writeTag(tag, PBF_FIXED64);
        this.writeFixed64(val);
      }
      /**
       * @param {number} tag
       * @param {number} val
       */
      writeSFixed64Field(tag, val) {
        this.writeTag(tag, PBF_FIXED64);
        this.writeSFixed64(val);
      }
      /**
       * @param {number} tag
       * @param {number} val
       */
      writeVarintField(tag, val) {
        this.writeTag(tag, PBF_VARINT);
        this.writeVarint(val);
      }
      /**
       * @param {number} tag
       * @param {number} val
       */
      writeSVarintField(tag, val) {
        this.writeTag(tag, PBF_VARINT);
        this.writeSVarint(val);
      }
      /**
       * @param {number} tag
       * @param {string} str
       */
      writeStringField(tag, str) {
        this.writeTag(tag, PBF_BYTES);
        this.writeString(str);
      }
      /**
       * @param {number} tag
       * @param {number} val
       */
      writeFloatField(tag, val) {
        this.writeTag(tag, PBF_FIXED32);
        this.writeFloat(val);
      }
      /**
       * @param {number} tag
       * @param {number} val
       */
      writeDoubleField(tag, val) {
        this.writeTag(tag, PBF_FIXED64);
        this.writeDouble(val);
      }
      /**
       * @param {number} tag
       * @param {boolean} val
       */
      writeBooleanField(tag, val) {
        this.writeVarintField(tag, +val);
      }
    };
  }
});

// node_modules/crx3/lib/crx3.pb.js
var require_crx3_pb = __commonJS({
  "node_modules/crx3/lib/crx3.pb.js"(exports2) {
    exports2.writeCrxFileHeader = writeCrxFileHeader;
    function writeCrxFileHeader(obj, pbf) {
      if (obj.sha256_with_rsa) for (const item of obj.sha256_with_rsa) pbf.writeMessage(2, writeAsymmetricKeyProof, item);
      if (obj.sha256_with_ecdsa) for (const item of obj.sha256_with_ecdsa) pbf.writeMessage(3, writeAsymmetricKeyProof, item);
      if (obj.verified_contents != null) pbf.writeBytesField(4, obj.verified_contents);
      if (obj.signed_header_data != null) pbf.writeBytesField(1e4, obj.signed_header_data);
    }
    exports2.writeAsymmetricKeyProof = writeAsymmetricKeyProof;
    function writeAsymmetricKeyProof(obj, pbf) {
      if (obj.public_key != null) pbf.writeBytesField(1, obj.public_key);
      if (obj.signature != null) pbf.writeBytesField(2, obj.signature);
    }
    exports2.writeSignedData = writeSignedData;
    function writeSignedData(obj, pbf) {
      if (obj.crx_id != null) pbf.writeBytesField(1, obj.crx_id);
    }
  }
});

// node_modules/mri/lib/index.js
var require_lib = __commonJS({
  "node_modules/mri/lib/index.js"(exports2, module2) {
    function toArr(any) {
      return any == null ? [] : Array.isArray(any) ? any : [any];
    }
    function toVal(out, key, val, opts) {
      var x, old = out[key], nxt = !!~opts.string.indexOf(key) ? val == null || val === true ? "" : String(val) : typeof val === "boolean" ? val : !!~opts.boolean.indexOf(key) ? val === "false" ? false : val === "true" || (out._.push((x = +val, x * 0 === 0) ? x : val), !!val) : (x = +val, x * 0 === 0) ? x : val;
      out[key] = old == null ? nxt : Array.isArray(old) ? old.concat(nxt) : [old, nxt];
    }
    module2.exports = function(args, opts) {
      args = args || [];
      opts = opts || {};
      var k, arr, arg, name, val, out = { _: [] };
      var i = 0, j = 0, idx = 0, len = args.length;
      const alibi = opts.alias !== void 0;
      const strict = opts.unknown !== void 0;
      const defaults = opts.default !== void 0;
      opts.alias = opts.alias || {};
      opts.string = toArr(opts.string);
      opts.boolean = toArr(opts.boolean);
      if (alibi) {
        for (k in opts.alias) {
          arr = opts.alias[k] = toArr(opts.alias[k]);
          for (i = 0; i < arr.length; i++) {
            (opts.alias[arr[i]] = arr.concat(k)).splice(i, 1);
          }
        }
      }
      for (i = opts.boolean.length; i-- > 0; ) {
        arr = opts.alias[opts.boolean[i]] || [];
        for (j = arr.length; j-- > 0; ) opts.boolean.push(arr[j]);
      }
      for (i = opts.string.length; i-- > 0; ) {
        arr = opts.alias[opts.string[i]] || [];
        for (j = arr.length; j-- > 0; ) opts.string.push(arr[j]);
      }
      if (defaults) {
        for (k in opts.default) {
          name = typeof opts.default[k];
          arr = opts.alias[k] = opts.alias[k] || [];
          if (opts[name] !== void 0) {
            opts[name].push(k);
            for (i = 0; i < arr.length; i++) {
              opts[name].push(arr[i]);
            }
          }
        }
      }
      const keys = strict ? Object.keys(opts.alias) : [];
      for (i = 0; i < len; i++) {
        arg = args[i];
        if (arg === "--") {
          out._ = out._.concat(args.slice(++i));
          break;
        }
        for (j = 0; j < arg.length; j++) {
          if (arg.charCodeAt(j) !== 45) break;
        }
        if (j === 0) {
          out._.push(arg);
        } else if (arg.substring(j, j + 3) === "no-") {
          name = arg.substring(j + 3);
          if (strict && !~keys.indexOf(name)) {
            return opts.unknown(arg);
          }
          out[name] = false;
        } else {
          for (idx = j + 1; idx < arg.length; idx++) {
            if (arg.charCodeAt(idx) === 61) break;
          }
          name = arg.substring(j, idx);
          val = arg.substring(++idx) || (i + 1 === len || ("" + args[i + 1]).charCodeAt(0) === 45 || args[++i]);
          arr = j === 2 ? [name] : name;
          for (idx = 0; idx < arr.length; idx++) {
            name = arr[idx];
            if (strict && !~keys.indexOf(name)) return opts.unknown("-".repeat(j) + name);
            toVal(out, name, idx + 1 < arr.length || val, opts);
          }
        }
      }
      if (defaults) {
        for (k in opts.default) {
          if (out[k] === void 0) {
            out[k] = opts.default[k];
          }
        }
      }
      if (alibi) {
        for (k in out) {
          arr = opts.alias[k] || [];
          while (arr.length > 0) {
            out[arr.shift()] = out[k];
          }
        }
      }
      return out;
    };
  }
});

// node_modules/crx3/lib/configuration.js
var require_configuration = __commonJS({
  "node_modules/crx3/lib/configuration.js"(exports2, module2) {
    var readFileSync7 = require("fs").readFileSync;
    var path9 = require("path");
    var mri = require_lib();
    module2.exports = function createConfiguration(options) {
      var config = new Configuration();
      if (options && typeof options === "object") {
        config.setFromOptions(options);
      }
      return config;
    };
    var NUMBER_OF_IGNORED_CLI_ARGS = 2;
    var CWD = process.env.PWD || process.cwd();
    var DEFAULT_CRX_PATH = path9.join(CWD, "web-extension.crx");
    var DEFAULT_ZIP_PATH = path9.join(CWD, "web-extension.zip");
    var DEFAULT_KEY_PATH = path9.join(CWD, "web-extension.pem");
    var DEFAULT_XML_PATH = path9.join(CWD, "web-extension.xml");
    function Configuration() {
      this.name = "";
      this.crxPath = DEFAULT_CRX_PATH;
      this.zipPath = "";
      this.keyPath = "";
      this.xmlPath = "";
      this.appVersion = void 0;
      this.crxURL = void 0;
      this.browserVersion = void 0;
      this.srcPaths = [];
      this.forceDateTime = 0;
    }
    Configuration.prototype.setFromArgv = function setFromArgv() {
      const argv = mri(process.argv.slice(NUMBER_OF_IGNORED_CLI_ARGS), {
        alias: {
          crxPath: ["o", "crx"],
          zipPath: ["z", "zip"],
          keyPath: ["p", "key"],
          xmlPath: ["x", "xml"]
        }
      });
      if (Array.isArray(argv._) && argv._.length > 0) {
        this.srcPaths = argv._.slice();
      }
      return this.setFromOptions(argv);
    };
    Configuration.prototype.setFromOptions = function setFromOptions(options = {}) {
      Object.keys(this).forEach((key) => {
        this[key] = Reflect.has(options, key) ? options[key] : this[key];
      });
      return this.sanitize();
    };
    Configuration.prototype.sanitize = function sanitize() {
      if (!this.name) {
        if (this.srcPaths.length === 1 && path9.extname(this.srcPaths[0]) === "") {
          this.name = path9.basename(this.srcPaths[0]);
        } else if (this.srcPaths.length > 0) {
          var manifest = this.srcPaths.filter((p) => path9.basename(p) === "manifest.json");
          if (manifest.length === 1) {
            this.name = path9.basename(path9.dirname(manifest[0]));
          }
        }
      }
      this.sanitizePath("crxPath", "crx", DEFAULT_CRX_PATH);
      this.sanitizePath("zipPath", "zip", DEFAULT_ZIP_PATH);
      this.sanitizePath("keyPath", "pem", DEFAULT_KEY_PATH);
      this.sanitizePath("xmlPath", "xml", DEFAULT_XML_PATH);
      this.crxPath = path9.resolve(CWD, this.crxPath);
      return this;
    };
    Configuration.prototype.sanitizePath = function sanitizePath(property, extension, fallback) {
      if (this[property] === true || this[property] === fallback) {
        this[property] = this.name ? `${this.name}.${extension}` : fallback;
      }
      if (this[property]) {
        this[property] = path9.resolve(CWD, this[property]);
      }
    };
    Configuration.prototype.helpText = function helpText() {
      const name = path9.basename(require.main.filename);
      const readmePath = path9.join(path9.dirname(__dirname), "README.md");
      const readme = readFileSync7(readmePath, "utf8");
      const readmeCLI = readme.match(/[#]+ Usage \(CLI\)\n(?<usage>[\w\W]+?)\n+[#]+/);
      const usage = readmeCLI && readmeCLI.groups.usage || `Read ${readmePath} for more information.`;
      return `Usage: ${name} [-o [path]] [-k [path]] [-z [path]] [-x [path]] directoryOrManifest

${usage}`;
    };
  }
});

// node_modules/crx3/lib/keypair.js
var require_keypair = __commonJS({
  "node_modules/crx3/lib/keypair.js"(exports2, module2) {
    var fs8 = require("fs");
    var crypto2 = require("crypto");
    module2.exports = createKeyPair;
    var RSA_KEY_LENGTH = 4096;
    function createKeyPair(keyPath = "") {
      if (!keyPath) {
        return createNewKeyPair(keyPath);
      }
      var keyPair = tryLoadKeyPair(keyPath);
      if (keyPair.privateKey && keyPair.publicKey) {
        return keyPair;
      } else if (keyPath && fs8.existsSync(keyPath)) {
        console.error(`"${keyPath}" already exists but could not be loaded.`);
        console.error(keyPair);
        return null;
      }
      return createNewKeyPair(keyPath);
    }
    function tryLoadKeyPair(keyPath) {
      try {
        const data = fs8.readFileSync(keyPath);
        return {
          privateKey: crypto2.createPrivateKey(data),
          publicKey: crypto2.createPublicKey(data),
          savedFile: null
        };
      } catch (e) {
        return e;
      }
    }
    function createNewKeyPair(keyPath) {
      const pair = crypto2.generateKeyPairSync("rsa", { modulusLength: RSA_KEY_LENGTH });
      pair.savedFile = null;
      if (!keyPath) {
        console.warn("No `keyPath` was specified. Private key will not be saved to a file.");
        return pair;
      }
      const privateKeyData = pair.privateKey.export({
        type: "pkcs8",
        format: "pem"
      });
      try {
        fs8.writeFileSync(keyPath, privateKeyData);
        pair.savedFile = keyPath;
      } catch (e) {
        console.error(`Could not write "${keyPath}" file.`);
        console.error(e);
        return null;
      }
      return pair;
    }
  }
});

// node_modules/crx3/lib/crx3stream.js
var require_crx3stream = __commonJS({
  "node_modules/crx3/lib/crx3stream.js"(exports2, module2) {
    var {
      WriteStream,
      fdatasync
    } = require("fs");
    var crypto2 = require("crypto");
    var PBf = (init_pbf(), __toCommonJS(pbf_exports)).default;
    var crxpb = require_crx3_pb();
    var config = require_configuration();
    var keypair = require_keypair();
    module2.exports = createCRX3Stream;
    function createCRX3Stream(path9, options) {
      return new CRX3Stream(path9, options);
    }
    var CRX3Stream = class extends WriteStream {
      constructor(path9, options) {
        if (!options && typeof path9 === "object") {
          options = path9;
          path9 = null;
        }
        if (path9 && typeof path9 === "string") {
          options = options || {};
          options.crxPath = path9;
        }
        const cfg = config(options);
        super(path9 || cfg.crxPath, options);
        this.setDefaultEncoding("binary");
        this.pos = this.pos || 0;
        this.crx = new CRX3StreamState(cfg, this.pos);
      }
      /* eslint-disable no-underscore-dangle */
      _write(chunk, encoding, callback) {
        if (this.crx.error) {
          process.nextTick(callback, this.crx.error);
          return;
        }
        if (!this.crx.sign) {
          this.crxInit(() => this._write(chunk, encoding, callback));
          return;
        }
        this.crx.sign.update(chunk, encoding);
        super._write(chunk, encoding, callback);
      }
      _writev(chunks, callback) {
        if (this.crx.error) {
          process.nextTick(callback, this.crx.error);
          return;
        }
        if (!this.crx.sign) {
          this.crxInit(() => this._writev(chunks, callback));
          return;
        }
        for (var i = 0, max = chunks.length; i < max; i++) {
          this.crx.sign.update(chunks[i].chunk, chunks[i].encoding);
        }
        super._writev(chunks, callback);
      }
      _final(callback) {
        if (this.crx.error) {
          process.nextTick(callback, this.crx.error);
          return;
        }
        this.crxFinish(callback);
      }
      /**
       * @private
       * @param {Function} callback
       */
      crxInit(callback) {
        this.crx.keys = keypair(this.crx.cfg.keyPath);
        if (!this.crx.keys) {
          this.crx.error = "CRX3 requires valid private key";
          callback();
          return;
        }
        this.crx.appId = createCrxId(this.crx.keys.publicKey);
        this.crx.encodedAppId = encodeAppId(this.crx.appId);
        this.crx.signedHeaderData = createSignedHeaderData(this.crx.appId);
        this.crx.sign = createSign(this.crx.signedHeaderData);
        const fauxHeader = createCRXFileHeader(this.crx.keys, this.crx.signedHeaderData, createSign(this.crx.signedHeaderData));
        this.pos = this.crx.pos + fauxHeader.length;
        callback();
      }
      /**
       * @private
       * @param {Function} callback
       */
      crxFinish(callback) {
        if (!this.crx.sign) {
          callback();
          return;
        }
        const final = (err) => {
          callback(err);
          process.nextTick(() => this.crx = null);
        };
        const done2 = typeof super._final === "function" ? (err) => super._final((err2) => final(err || err2)) : final;
        const done1 = (err) => fdatasync(this.fd, (err2) => done2(err || err2));
        this.pos = this.crx.pos;
        super._write(createCRXFileHeader(this.crx.keys, this.crx.signedHeaderData, this.crx.sign), "binary", done1);
      }
      /* eslint-enable no-underscore-dangle */
    };
    function CRX3StreamState(cfg, pos = 0) {
      this.cfg = cfg;
      this.pos = pos || 0;
      this.error = null;
      this.keys = null;
      this.appId = null;
      this.encodedAppId = "";
      this.signedHeaderData = null;
      this.sign = null;
    }
    var CRX_ID_SIZE = 16;
    var SIZE_BYTES = 4;
    var kSignature = Buffer.from("Cr24", "utf8");
    var kVersion = Buffer.from([3, 0, 0, 0]);
    var kSignatureContext = Buffer.from("CRX3 SignedData\0", "utf8");
    function createCrxId(publicKey) {
      var hash = crypto2.createHash("sha256");
      hash.update(publicKey.export({
        type: "spki",
        format: "der"
      }));
      return hash.digest().slice(0, CRX_ID_SIZE);
    }
    function encodeAppId(appId) {
      return appId.toString("hex").split("").map((x) => (parseInt(x, 16) + 10).toString(26)).join("");
    }
    function createSignedHeaderData(appId) {
      const pb = new PBf();
      crxpb.writeSignedData({ crx_id: appId }, pb);
      return pb.finish();
    }
    function createSign(signedHeaderData) {
      var hash = crypto2.createSign("sha256");
      hash.update(kSignatureContext);
      var sizeOctets = Buffer.allocUnsafe(SIZE_BYTES);
      sizeOctets.writeUInt32LE(signedHeaderData.length, 0);
      hash.update(sizeOctets);
      hash.update(signedHeaderData);
      return hash;
    }
    function createCRXFileHeader(keyPair, signedHeaderData, sign) {
      const pb = new PBf();
      crxpb.writeCrxFileHeader({
        sha256_with_rsa: [
          {
            public_key: keyPair.publicKey.export({
              type: "spki",
              format: "der"
            }),
            signature: Buffer.from(sign.sign(keyPair.privateKey), "binary")
          }
        ],
        signed_header_data: signedHeaderData
      }, pb);
      const header = Buffer.from(pb.finish());
      const size = 0 + kSignature.length + kVersion.length + SIZE_BYTES + header.length;
      var result = Buffer.allocUnsafe(size);
      var index = 0;
      kSignature.copy(result, index);
      kVersion.copy(result, index += kSignature.length);
      result.writeUInt32LE(header.length, index += kVersion.length);
      header.copy(result, index += SIZE_BYTES);
      return result;
    }
  }
});

// node_modules/crx3/lib/findCommonPath.js
var require_findCommonPath = __commonJS({
  "node_modules/crx3/lib/findCommonPath.js"(exports2, module2) {
    var pathSeparator = require("path").sep;
    module2.exports = findCommonPath;
    function findCommonPath(paths) {
      if (!Array.isArray(paths) || paths.length < 1) {
        return "";
      }
      var lastSeparatorAt = paths[0].lastIndexOf(pathSeparator);
      if (lastSeparatorAt < 0) {
        return "";
      }
      if (lastSeparatorAt < 1) {
        return pathSeparator;
      }
      var common = paths[0].substring(0, lastSeparatorAt + 1);
      if (paths.length < 2) {
        return common;
      }
      common = common.split(pathSeparator);
      var lastCommonIndex = common.length - 1;
      lastCommonIndex -= 1;
      var current;
      var i;
      var m;
      for (var index = 1, max = paths.length; index < max; index++) {
        current = paths[index].split(pathSeparator);
        for (i = 0, m = current.length; i < m; i++) {
          if (i > lastCommonIndex) {
            break;
          }
          if (current[i] !== common[i]) {
            lastCommonIndex = i - 1;
            break;
          }
        }
      }
      common.length = lastCommonIndex + 1;
      return common.join(pathSeparator) + pathSeparator;
    }
  }
});

// node_modules/crx3/lib/getFilePaths.js
var require_getFilePaths = __commonJS({
  "node_modules/crx3/lib/getFilePaths.js"(exports2, module2) {
    var fs8 = require("fs");
    var path9 = require("path");
    module2.exports = getFilePaths;
    function getFilePaths(list) {
      if (!Array.isArray(list) || list.length < 1) {
        return [];
      }
      var stat;
      if (list.length === 1 && path9.basename(list[0]) === "manifest.json") {
        stat = fs8.statSync(path9.dirname(list[0]));
        stat.name = path9.dirname(list[0]);
        return scanList([stat]);
      }
      return scanList(list.map((file) => {
        try {
          stat = fs8.statSync(file);
          stat.name = file;
          return stat;
        } catch (err) {
          return null;
        }
      }));
    }
    function scanList(list, parent = "") {
      const result = [];
      var filepath;
      for (var i = 0, max = list.length; i < max; i++) {
        if (!list[i]) {
          continue;
        }
        filepath = path9.join(parent, list[i].name);
        if (list[i].isDirectory()) {
          Array.prototype.push.apply(result, scanList(fs8.readdirSync(filepath, { withFileTypes: true }), filepath));
        } else if (list[i].isFile()) {
          result.push(filepath);
        }
      }
      return result;
    }
  }
});

// node_modules/crx3/lib/testVersion.js
var require_testVersion = __commonJS({
  "node_modules/crx3/lib/testVersion.js"(exports2, module2) {
    module2.exports = testVersionRequirement;
    function testVersionRequirement(actual, expected) {
      if (!expected) {
        return true;
      }
      if (!actual) {
        return false;
      }
      const a = actual.split(".");
      const e = expected.split(".");
      var ai;
      var ei;
      for (var index = 0, max = Math.max(a.length, e.length); index < max; index++) {
        ai = a[index] || "0";
        ei = e[index] || "0";
        if (ai === ei) {
          continue;
        }
        if (isNaN(ai) || isNaN(ei)) {
          return stringCompare(ai, ei) > 0;
        }
        return parseInt(ai, 10) > parseInt(ei, 10);
      }
      return true;
    }
    function stringCompare(actual = "", expected = "") {
      const a = actual.split("-");
      const e = expected.split("-");
      var ai;
      var ei;
      for (var index = 0, max = Math.max(a.length, e.length); index < max; index++) {
        ai = a[index];
        ei = e[index];
        if (typeof ai === "undefined") {
          ai = index > 0 && isNaN(ei) ? "z" : "0";
        }
        if (typeof ei === "undefined") {
          ei = index > 0 && isNaN(ai) ? "z" : "0";
        }
        if (ai === ei) {
          continue;
        }
        if (isNaN(ai) || isNaN(ei)) {
          return ai.localeCompare(ei, void 0, { numeric: true });
        }
        return parseInt(ai, 10) - parseInt(ei, 10);
      }
      return 0;
    }
  }
});

// node_modules/crx3/lib/writeCRX3File.js
var require_writeCRX3File = __commonJS({
  "node_modules/crx3/lib/writeCRX3File.js"(exports2, module2) {
    var path9 = require("path");
    var createWriteStream = require("fs").createWriteStream;
    var yazl = require_yazl();
    var crx3stream = require_crx3stream();
    var findCommonPath = require_findCommonPath();
    var getFilePaths = require_getFilePaths();
    var testVersion = require_testVersion();
    module2.exports = function writeCRX3File(files, options) {
      if (!options && typeof files === "object" && !Array.isArray(files)) {
        options = files;
        files = null;
      }
      if ((!files || files.length < 1) && !options) {
        return Promise.reject(new Error("No files found"));
      }
      var crxStream = crx3stream(options);
      if (typeof files === "object" && typeof files.pipe === "function") {
        return writeFromZIPStream(crxStream, files);
      }
      if (!files || files.length < 1) {
        files = crxStream.crx.cfg.srcPaths;
      }
      files = getFilePaths(files);
      if (!files || files.length < 1) {
        return Promise.reject(new Error("No files found"));
      }
      return writeFromListOfFiles(crxStream, files);
    };
    function writeFromZIPStream(crxStream, zipStream) {
      return new Promise((resolve6, reject) => {
        var info = {};
        var xmlStream = null;
        crxStream.once("error", reject);
        crxStream.once("finish", () => {
          info.appId = crxStream.crx.encodedAppId;
          Object.assign(info, { newKey: crxStream.crx.keys.savedFile }, crxStream.crx.cfg);
          if (crxStream.crx.cfg.xmlPath) {
            xmlStream = writeUpdateManifestXML(crxStream.crx.cfg.xmlPath, crxStream.crx.encodedAppId, {
              version: crxStream.crx.cfg.appVersion,
              url: crxStream.crx.cfg.crxURL,
              browser: crxStream.crx.cfg.browserVersion
            });
          }
        });
        crxStream.once("close", () => xmlStream && xmlStream.once("close", () => resolve6(info)) || resolve6(info));
        zipStream.once("error", reject);
        zipStream.pipe(crxStream);
        if (crxStream.crx.cfg.zipPath) {
          var zipCopyStream = createWriteStream(crxStream.crx.cfg.zipPath);
          zipStream.pipe(zipCopyStream);
        }
      });
    }
    function writeFromListOfFiles(crxStream, files) {
      return new Promise((resolve6, reject) => {
        const rootPath = findCommonPath(files);
        const manifestPath = path9.join(rootPath, "manifest.json");
        if (files.indexOf(manifestPath) < 0) {
          crxStream.end(() => reject(new Error(`"${manifestPath}" file is missing`)));
          return;
        }
        const zip = new yazl.ZipFile();
        zip.outputStream.once("error", reject);
        if (crxStream.crx.cfg.xmlPath) {
          const manifestData = require(path9.resolve(manifestPath));
          crxStream.crx.cfg.setFromOptions({
            appVersion: manifestData.version || crxStream.crx.cfg.appVersion,
            browserVersion: manifestData.minimum_chrome_version || crxStream.crx.cfg.browserVersion
          });
        }
        writeFromZIPStream(crxStream, zip.outputStream).then(resolve6).catch(reject);
        const zipOptions = { compressionLevel: 9 };
        if (crxStream.crx.cfg.forceDateTime > 0) {
          zipOptions.mtime = new Date(crxStream.crx.cfg.forceDateTime);
        }
        files.forEach((file) => zip.addFile(file, file.replace(rootPath, ""), zipOptions));
        zip.end();
      });
    }
    var BROWSER_VERSION_MINIMUM = "64.0.3242";
    function writeUpdateManifestXML(filePath, appId, info = {}) {
      info.version = info.version || process.env.APP_VERSION || "${APP_VERSION}";
      info.url = info.url || process.env.CRX_URL || "${CRX_URL}";
      info.browser = info.browser || process.env.BROWSER_VERSION || BROWSER_VERSION_MINIMUM;
      if (!testVersion(info.browser, BROWSER_VERSION_MINIMUM)) {
        info.browser = BROWSER_VERSION_MINIMUM;
      }
      const xmlStream = createWriteStream(filePath);
      xmlStream.end(`<?xml version="1.0" encoding="UTF-8"?>
<gupdate xmlns="http://www.google.com/update2/response" protocol="2.0">
  <app appid="${appId}">
    <updatecheck codebase="${info.url}" version="${info.version}" prodversionmin="${info.browser}" />
  </app>
</gupdate>`);
      return xmlStream;
    }
  }
});

// node_modules/crx3/index.js
var require_crx3 = __commonJS({
  "node_modules/crx3/index.js"(exports2, module2) {
    module2.exports = require_writeCRX3File();
  }
});

// electron/main.ts
var main_exports = {};
__export(main_exports, {
  captureErrorScreenshot: () => captureErrorScreenshot,
  errorScreenshotDir: () => errorScreenshotDir
});
module.exports = __toCommonJS(main_exports);
var import_electron4 = require("electron");
var os = __toESM(require("os"));
var path8 = __toESM(require("path"));
var fs7 = __toESM(require("fs"));
var http2 = __toESM(require("http"));
var net = __toESM(require("net"));
var crypto = __toESM(require("crypto"));
var import_child_process = require("child_process");

// electron/browser-manager.ts
var import_electron = require("electron");

// electron/smart-locator.ts
function __rpaSmartLocators(el) {
  const doc = el.ownerDocument || (typeof document !== "undefined" ? document : null);
  if (!el || el.nodeType !== 1 || !doc) return null;
  function xpLit(v) {
    const s = String(v);
    if (s.indexOf("'") === -1) return "'" + s + "'";
    if (s.indexOf('"') === -1) return '"' + s + '"';
    return "concat('" + s.split("'").join(`', "'", '`) + "')";
  }
  function cssEsc(s) {
    return String(s).replace(/([^a-zA-Z0-9_-])/g, "\\$1");
  }
  function countCss(sel) {
    try {
      return doc.querySelectorAll(sel).length;
    } catch (e) {
      return -1;
    }
  }
  function countXp(sel) {
    try {
      return doc.evaluate("count(" + sel + ")", doc, null, XPathResult.NUMBER_TYPE, null).numberValue;
    } catch (e) {
      return -1;
    }
  }
  const out = [];
  function push(list, label, selector, type, confidence) {
    if (!selector) return;
    selector = String(selector).trim();
    if (!selector) return;
    for (let i = 0; i < list.length; i++) {
      if (list[i].selector === selector && list[i].type === type) return;
    }
    list.push({
      label,
      selector,
      type,
      confidence,
      matchCount: type === "xpath" ? countXp(selector) : countCss(selector)
    });
  }
  const tag = el.tagName ? el.tagName.toLowerCase() : "";
  if (!tag) return null;
  const id = el.id || "";
  const stableCls = [];
  if (el.classList) {
    for (let ci = 0; ci < el.classList.length && stableCls.length < 3; ci++) {
      const c = el.classList[ci];
      if (!/^[a-f0-9]{6,}$/i.test(c) && !/\d{5,}/.test(c) && c.length <= 40) stableCls.push(c);
    }
  }
  let similarGroup = 0;
  if (el.parentElement) {
    const sibs = el.parentElement.children;
    let sameTag = 0;
    for (let si = 0; si < sibs.length; si++) {
      if (sibs[si].tagName === el.tagName) sameTag++;
    }
    if (sameTag > 1) similarGroup = sameTag;
  }
  function buildGroup() {
    if (!similarGroup || similarGroup < 2 || !el.parentElement) return null;
    const parent2 = el.parentElement;
    const tagName = el.tagName.toLowerCase();
    const parentId = parent2.id && /^[A-Za-z][\w-:.]*$/.test(parent2.id) ? parent2.id : "";
    const parentCls = [];
    if (parent2.classList) {
      for (let ci = 0; ci < parent2.classList.length && parentCls.length < 2; ci++) {
        const c = parent2.classList[ci];
        if (!/^[a-f0-9]{6,}$/i.test(c) && !/\d{5,}/.test(c) && c.length <= 40) parentCls.push(c);
      }
    }
    const attempts = [];
    if (parentId) {
      attempts.push({ label: "\u76F8\u4F3C\u5143\u7D20\u7EC4\uFF08\u7236 ID\uFF09", selector: "#" + cssEsc(parentId) + " > " + tagName, type: "css", confidence: 90 });
    }
    if (parentCls.length) {
      attempts.push({ label: "\u76F8\u4F3C\u5143\u7D20\u7EC4\uFF08\u7236\u7C7B\uFF09", selector: parent2.tagName.toLowerCase() + "." + parentCls.map(cssEsc).join(".") + " > " + tagName, type: "css", confidence: 80 });
    }
    if (parentId) {
      attempts.push({ label: "\u76F8\u4F3C\u5143\u7D20\u7EC4\uFF08\u7236 ID \xB7 XPath\uFF09", selector: "//*[@id=" + xpLit(parentId) + "]/" + tagName, type: "xpath", confidence: 85 });
    } else if (parentCls.length) {
      attempts.push({ label: "\u76F8\u4F3C\u5143\u7D20\u7EC4\uFF08\u7236\u7C7B \xB7 XPath\uFF09", selector: "//*[contains(@class, " + xpLit(parentCls[0]) + ")]/" + tagName, type: "xpath", confidence: 75 });
    }
    for (let ai = 0; ai < attempts.length; ai++) {
      const a = attempts[ai];
      const count = a.type === "xpath" ? countXp(a.selector) : countCss(a.selector);
      if (count < 2) continue;
      let contains = false;
      try {
        const list = [];
        if (a.type === "xpath") {
          const r = doc.evaluate(a.selector, doc, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
          for (let i = 0; i < r.snapshotLength; i++) list.push(r.snapshotItem(i));
        } else {
          const nodes = doc.querySelectorAll(a.selector);
          for (let i = 0; i < nodes.length; i++) list.push(nodes[i]);
        }
        contains = list.indexOf(el) !== -1;
      } catch (e) {
        contains = false;
      }
      if (!contains) continue;
      return { label: a.label, selector: a.selector, type: a.type, confidence: a.confidence, matchCount: count };
    }
    return null;
  }
  const group = buildGroup();
  if (id && /^[A-Za-z][\w-:.]*$/.test(id)) push(out, "ID", "#" + cssEsc(id), "css", 95);
  const nm = el.getAttribute("name");
  if (nm) push(out, "Name", tag + '[name="' + nm.replace(/"/g, '\\"') + '"]', "css", 90);
  const cssAttrs = ["data-testid", "data-test", "data-qa", "aria-label", "placeholder", "title"];
  for (let ai = 0; ai < cssAttrs.length; ai++) {
    const av = el.getAttribute(cssAttrs[ai]);
    if (av) {
      push(
        out,
        cssAttrs[ai],
        tag + "[" + cssAttrs[ai] + '="' + av.replace(/"/g, '\\"') + '"]',
        "css",
        cssAttrs[ai] === "data-testid" ? 95 : 85
      );
    }
  }
  if (stableCls.length) push(out, "Class", tag + "." + stableCls.map(cssEsc).join("."), "css", 80);
  (function() {
    const parts = [];
    let cur = el, depth = 0;
    while (cur && cur.nodeType === 1 && depth < 6) {
      let part = cur.tagName.toLowerCase();
      if (cur.id && /^[A-Za-z][\w-:.]*$/.test(cur.id)) {
        parts.unshift("#" + cssEsc(cur.id));
        break;
      }
      const par = cur.parentElement;
      if (par) {
        let tot = 0, idx = 1;
        for (let q = 0; q < par.children.length; q++) {
          if (par.children[q].tagName === cur.tagName) {
            if (par.children[q] === cur) idx = tot + 1;
            tot++;
          }
        }
        if (tot > 1) part += ":nth-of-type(" + idx + ")";
      }
      parts.unshift(part);
      cur = cur.parentElement;
      depth++;
    }
    if (parts.length) push(out, "CSS \u8DEF\u5F84", parts.join(" > "), "css", 50);
  })();
  if (id) {
    const raw = String(id).trim();
    let dyn = null;
    if (/^(?:id-|_)?\d+$/.test(raw)) {
      dyn = null;
    } else {
      const m1 = raw.match(/^(.*?)[-_:](\d{2,})$/);
      if (m1 && m1[1] && m1[1].length >= 3 && /[a-z]/i.test(m1[1])) dyn = m1[1];
      else {
        const m2 = raw.match(/^(.*?)(\d{4,})$/);
        if (m2 && m2[1] && m2[1].length >= 3 && /[a-z]/i.test(m2[1])) dyn = m2[1];
        else if (/\d{4,}/.test(raw)) {
          const pre = raw.split(/\d{4,}/)[0];
          dyn = pre && pre.length >= 3 && /[a-z]/i.test(pre) ? pre : null;
        }
      }
    }
    if (dyn) {
      push(out, "ID \u524D\u7F00 [starts-with\xB7\u52A8\u6001]", "//" + tag + "[starts-with(@id, " + xpLit(dyn) + ")]", "xpath", 92);
      push(out, "ID \u5305\u542B [contains\xB7\u52A8\u6001]", "//" + tag + "[contains(@id, " + xpLit(dyn) + ")]", "xpath", 90);
      push(out, "ID [\u53EF\u80FD\u52A8\u6001]", "//" + tag + "[@id=" + xpLit(raw) + "]", "xpath", 75);
    } else {
      push(out, "ID [\u552F\u4E00]", "//" + tag + "[@id=" + xpLit(raw) + "]", "xpath", 95);
    }
  }
  const xpAttrs = [
    ["data-testid", 95],
    ["name", 90],
    ["aria-label", 85],
    ["placeholder", 85],
    ["alt", 90],
    ["href", 85],
    ["title", 80],
    ["src", 80],
    ["role", 75],
    ["type", 70],
    ["value", 70]
  ];
  for (let xi = 0; xi < xpAttrs.length; xi++) {
    const an = xpAttrs[xi][0], ac = xpAttrs[xi][1];
    const av = el.getAttribute(an);
    if (av && av.length <= 120) {
      push(out, an + " [\u5C5E\u6027]", "//" + tag + "[@" + an + "=" + xpLit(av) + "]", "xpath", ac);
    }
  }
  let directText = "";
  if (el.childNodes) {
    const dt = [];
    for (let di = 0; di < el.childNodes.length; di++) {
      if (el.childNodes[di].nodeType === 3) {
        const t = (el.childNodes[di].textContent || "").trim();
        if (t) dt.push(t);
      }
    }
    directText = dt.join(" ").trim();
  }
  const fullText = (el.textContent || "").trim().replace(/\s+/g, " ");
  if (directText && directText.length <= 50) {
    push(out, "\u6587\u672C [\u7CBE\u786E]", "//" + tag + "[text()=" + xpLit(directText) + "]", "xpath", 85);
    push(out, "\u6587\u672C [normalize-space]", "//" + tag + "[normalize-space(text())=" + xpLit(directText) + "]", "xpath", 80);
    if (directText.length > 10) {
      push(out, "\u6587\u672C [contains]", "//" + tag + "[contains(text(), " + xpLit(directText.substring(0, 20)) + ")]", "xpath", 70);
    }
    if (directText.length > 5) {
      push(out, "\u6587\u672C [starts-with]", "//" + tag + "[starts-with(text(), " + xpLit(directText.substring(0, 15)) + ")]", "xpath", 75);
    }
  } else if (!directText && fullText && fullText.length <= 50) {
    push(out, "\u5168\u6587 [normalize-space]", "//" + tag + "[normalize-space()=" + xpLit(fullText) + "]", "xpath", 65);
  }
  let parent = el.parentElement;
  while (parent && parent !== doc.body) {
    if (parent.id) {
      push(out, "\u7236 ID \u4E0A\u4E0B\u6587", "//*[@id=" + xpLit(parent.id) + "]//" + tag, "xpath", 85);
      push(out, "\u7236 ID \u76F4\u63A5\u5B50\u7EA7", "//*[@id=" + xpLit(parent.id) + "]/" + tag, "xpath", 80);
      break;
    }
    const tid = parent.getAttribute ? parent.getAttribute("data-testid") : null;
    if (tid) {
      push(out, "\u7236 testid \u4E0A\u4E0B\u6587", "//*[@data-testid=" + xpLit(tid) + "]//" + tag, "xpath", 90);
      break;
    }
    parent = parent.parentElement;
  }
  const landmarks = ["nav", "main", "aside", "header", "footer", "form", "section", "article"];
  parent = el.parentElement;
  while (parent && parent !== doc.body) {
    const pt = parent.tagName ? parent.tagName.toLowerCase() : "";
    if (landmarks.indexOf(pt) !== -1) {
      push(out, "\u8BED\u4E49\u5730\u6807\u4E0A\u4E0B\u6587", "//" + pt + "//" + tag, "xpath", 80);
      if (parent.classList && parent.classList.length) {
        for (let li = 0; li < parent.classList.length; li++) {
          const lc = parent.classList[li];
          if (!/^[a-f0-9]{6,}$/i.test(lc) && !/\d{5,}/.test(lc)) {
            push(out, "\u5730\u6807+\u7C7B\u4E0A\u4E0B\u6587", "//" + pt + "[contains(@class, " + xpLit(lc) + ")]//" + tag, "xpath", 85);
            break;
          }
        }
      }
      break;
    }
    parent = parent.parentElement;
  }
  parent = el.parentElement;
  if (parent && parent.classList && parent.classList.length) {
    for (let pi = 0; pi < parent.classList.length; pi++) {
      const pc = parent.classList[pi];
      if (!/^[a-f0-9]{6,}$/i.test(pc) && !/\d{5,}/.test(pc)) {
        push(out, "\u7236\u7C7B\u4E0A\u4E0B\u6587", "//*[contains(@class, " + xpLit(pc) + ")]//" + tag, "xpath", 75);
        break;
      }
    }
  }
  let best = null;
  for (let bi = 0; bi < out.length; bi++) {
    if (out[bi].matchCount === 1 && (!best || out[bi].confidence > best.confidence)) best = out[bi];
  }
  if (!best) {
    for (let bj = 0; bj < out.length; bj++) {
      if (out[bj].matchCount > 1 && (!best || out[bj].confidence > best.confidence)) best = out[bj];
    }
  }
  if (!best && out.length) best = out[0];
  out.sort(function(a, b) {
    const ua = a.matchCount === 1 ? 1 : 0, ub = b.matchCount === 1 ? 1 : 0;
    if (ua !== ub) return ub - ua;
    const ca = a.matchCount > 0 ? a.matchCount : 9999;
    const cb = b.matchCount > 0 ? b.matchCount : 9999;
    if (ca !== cb) return ca - cb;
    return b.confidence - a.confidence;
  });
  const attrsObj = {};
  if (el.attributes) {
    for (let k = 0; k < el.attributes.length; k++) {
      attrsObj[el.attributes[k].name] = el.attributes[k].value;
    }
  }
  return {
    candidates: out,
    best: best ? { selector: best.selector, type: best.type, matchCount: best.matchCount, label: best.label } : null,
    /** 相似元素组定位器（拾取列表项时给得出，否则 null） */
    group,
    similarGroup,
    tag,
    id,
    name: el.getAttribute("name") || "",
    classes: stableCls,
    text: fullText.substring(0, 80),
    attrs: attrsObj,
    pageUrl: doc.defaultView && doc.defaultView.location ? doc.defaultView.location.href : ""
  };
}
if (typeof window !== "undefined") {
  window.__rpaSmartLocators = __rpaSmartLocators;
}
if (typeof module !== "undefined" && module.exports !== void 0) {
  module.exports = __rpaSmartLocators;
}

// electron/browser-manager.ts
function parseProxy(raw) {
  const s = String(raw || "").trim();
  if (!s) return null;
  let rest = s;
  let username;
  let password;
  const cred = /^([^:@/]+):([^@]*)@(.+)$/.exec(s);
  if (cred) {
    username = cred[1];
    password = cred[2];
    rest = cred[3];
  }
  let server = rest;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(server)) server = "http://" + server;
  return username ? { server, username, password } : { server };
}
var playwrightCache = null;
function getPlaywright() {
  if (!playwrightCache) playwrightCache = require("playwright");
  return playwrightCache;
}
function toPwSelector(selector, selectorType) {
  const type = selectorType || "css";
  if (type === "xpath") {
    const s = String(selector || "").trim();
    return s.startsWith("/") || s.startsWith("(") ? `xpath=${s}` : `xpath=.//${s}`;
  }
  if (type === "text") return `text=${selector}`;
  return selector;
}
var FIND_HELPER = `
  window.__rpaFindAll = window.__rpaFindAll || function(sel, type) {
    try {
      type = type || 'css';
      if (type === 'xpath') {
        var r = document.evaluate(sel, document, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
        var arr = [];
        for (var i = 0; i < r.snapshotLength; i++) arr.push(r.snapshotItem(i));
        return arr;
      }
      if (type === 'text') {
        var xp = '//*[normalize-space(text())="' + sel + '"]';
        var r2 = document.evaluate(xp, document, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
        var arr2 = [];
        for (var j = 0; j < r2.snapshotLength; j++) arr2.push(r2.snapshotItem(j));
        return arr2;
      }
      return Array.prototype.slice.call(document.querySelectorAll(sel));
    } catch (e) { return []; }
  };
  // \u76F8\u4F3C\u5143\u7D20\u7EC4\u7684\u300C\u7B2C\u51E0\u4E2A\u300D\u5728\u8FD9\u91CC\u5B9A\u4E49\u4E00\u6B21\uFF1A\u8C03\u7528\u65B9\u4E00\u5F8B\u4F20\u7528\u6237\u586B\u7684\u5E8F\u53F7\uFF081 \u8D77\uFF0C\u7559\u7A7A / 0 / \u975E\u6CD5 = \u7B2C 1 \u4E2A\uFF09\uFF0C
  // DOM \u6570\u7EC4\u662F 0 \u8D77\uFF0C\u6362\u7B97\u53EA\u5728\u8FD9\u4E00\u5904\u505A\u3002
  window.__rpaFind = window.__rpaFind || function(sel, type, nth) {
    var n = Math.floor(Number(nth));
    if (!(n > 0)) n = 1;
    type = type || 'css';
    try {
      if (n === 1) {
        if (type === 'xpath') {
          var r0 = document.evaluate(sel, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null);
          return r0.singleNodeValue;
        }
        if (type === 'text') {
          var xp0 = '//*[normalize-space(text())="' + sel + '"]';
          var r02 = document.evaluate(xp0, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null);
          return r02.singleNodeValue;
        }
        return document.querySelector(sel);
      }
      return window.__rpaFindAll(sel, type)[n - 1] || null;
    } catch (e) { return null; }
  };
  // \u627E\u4E0D\u5230\u65F6\u7684\u53EF\u884C\u52A8\u4FE1\u606F\uFF1A\u8FD9\u4E2A\u9009\u62E9\u5668\u73B0\u5728\u5230\u5E95\u5339\u914D\u51E0\u4E2A
  // \uFF08\u76F8\u4F3C\u5143\u7D20\u7EC4\u586B\u4E86\u4E0D\u5B58\u5728\u7684\u5E8F\u53F7\u65F6\uFF0C\u7528\u6237\u53EA\u6709\u77E5\u9053\u300C\u5B9E\u9645\u53EA\u6709\u51E0\u4E2A\u300D\u624D\u80FD\u6539\u5BF9\uFF09
  window.__rpaMiss = window.__rpaMiss || function(sel, type) {
    try { return window.__rpaFindAll(sel, type).length; } catch (e) { return 0; }
  };
`;
function nth1(value) {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) && n > 0 ? n : 1;
}
function nth0(value) {
  return nth1(value) - 1;
}
function buildTypeScript(selector, selectorType, text, clearFirst = true, index = 1) {
  return `
      (function() {
        ${FIND_HELPER}
        var el = window.__rpaFind(${JSON.stringify(selector)}, ${JSON.stringify(selectorType)}, ${nth1(index)});
        if (!el) return { success: false, error: 'Element not found', matchCount: window.__rpaMiss(${JSON.stringify(selector)}, ${JSON.stringify(selectorType)}) };
        el.focus();
        var text = ${JSON.stringify(text)};
        if (${JSON.stringify(clearFirst !== false)}) {
          el.value = '';
        } else if (el.value === undefined || el.value === null) {
          el.value = '';
        }
        el.value = (el.value || '') + text;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        for (var i = 0; i < text.length; i++) {
          el.dispatchEvent(new KeyboardEvent('keydown', { key: text[i], bubbles: true }));
          el.dispatchEvent(new KeyboardEvent('keypress', { key: text[i], bubbles: true }));
          el.dispatchEvent(new KeyboardEvent('keyup', { key: text[i], bubbles: true }));
        }
        return { success: true };
      })()
    `;
}
function buildExtractScript(selector, selectorType, attribute, extractAll = false, index = 1) {
  return `
      (function() {
        ${FIND_HELPER}
        var attr = ${JSON.stringify(attribute)};
        var sel = ${JSON.stringify(selector)};
        var type = ${JSON.stringify(selectorType)};
        if (attr === 'links') {
          return { success: true, data: [...document.querySelectorAll('a')].map(function(a) {
            return { text: a.textContent ? a.textContent.trim() : '', href: a.getAttribute('href') };
          }) };
        }
        if (${JSON.stringify(extractAll === true)}) {
          // \u8D70 __rpaFindAll\uFF1Acss / xpath / \u6587\u672C\u4E09\u79CD\u9009\u62E9\u5668\u7C7B\u578B\u90FD\u8981\u80FD\u300C\u63D0\u53D6\u5168\u90E8\u300D\uFF08\u539F\u6765\u53EA\u8BA4 css\uFF09
          return { success: true, data: window.__rpaFindAll(sel, type).map(function(e) {
            if (attr === 'html') return e.innerHTML;
            if (attr === 'text') return e.textContent ? e.textContent.trim() : '';
            if (attr === 'value') return e.value;
            return e.getAttribute(attr);
          }) };
        }
        var el = window.__rpaFind(sel, type, ${nth1(index)});
        if (!el) return { success: false, data: null, error: 'Element not found', matchCount: window.__rpaMiss(sel, type) };
        var data;
        if (attr === 'text') data = el.textContent ? el.textContent.trim() : '';
        else if (attr === 'html') data = el.innerHTML;
        else if (attr === 'value') data = el.value;
        else data = el.getAttribute(attr);
        return { success: true, data: data };
      })()
    `;
}
function buildWaitStateScript(selector, selectorType, index = 1) {
  return `
        (function() {
          ${FIND_HELPER}
          var el = window.__rpaFind(${JSON.stringify(selector)}, ${JSON.stringify(selectorType)}, ${nth1(index)});
          var exists = !!el;
          var visible = false;
          if (exists) {
            var rect = el.getBoundingClientRect();
            var style = window.getComputedStyle(el);
            visible = rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none' && style.opacity !== '0';
          }
          return { exists: exists, visible: visible };
        })()
      `;
}
function buildElementRectScript(selector, index = 1) {
  return `
          (function() {
            ${FIND_HELPER}
            var el = window.__rpaFind(${JSON.stringify(selector)}, 'css', ${nth1(index)});
            if (!el) return null;
            var r = el.getBoundingClientRect();
            return { x: Math.max(0, Math.floor(r.left)), y: Math.max(0, Math.floor(r.top + window.scrollY)), width: Math.max(1, Math.ceil(r.width)), height: Math.max(1, Math.ceil(r.height)) };
          })()
        `;
}
var PICKER_SCRIPT = `
  function() {
    return new Promise(function(resolve) {
      var finished = false;
      var overlay = null;
      var label = null;

      function swallow(e) { e.preventDefault(); e.stopPropagation(); }

      function cleanup() {
        window.removeEventListener('mouseover', onMouseOver, true);
        window.removeEventListener('mousedown', swallow, true);
        window.removeEventListener('click', onClick, true);
        window.removeEventListener('keydown', onKeydown, true);
        if (overlay) overlay.remove();
        if (label) label.remove();
        overlay = null; label = null;
        window.__rpaPickerActive = false;
      }

      function finish(result) {
        if (finished) return;
        finished = true;
        cleanup();
        resolve(result);
      }

      function ensureOverlay() {
        if (overlay) return;
        overlay = document.createElement('div');
        overlay.setAttribute('data-rpa-picker', 'overlay');
        overlay.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483646;border:2px solid #1677ff;background:rgba(22,119,255,0.12);border-radius:2px;display:none;';
        document.body.appendChild(overlay);
        label = document.createElement('div');
        label.setAttribute('data-rpa-picker', 'label');
        label.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483647;background:#1677ff;color:#fff;font:11px/1.4 monospace;padding:2px 6px;border-radius:3px;white-space:nowrap;display:none;';
        document.body.appendChild(label);
      }

      function onMouseOver(e) {
        var el = e.target;
        if (!el || el.nodeType !== 1 || el.hasAttribute('data-rpa-picker')) return;
        ensureOverlay();
        var r = el.getBoundingClientRect();
        overlay.style.display = 'block';
        overlay.style.left = r.left + 'px';
        overlay.style.top = r.top + 'px';
        overlay.style.width = r.width + 'px';
        overlay.style.height = r.height + 'px';
        var tag = el.tagName ? el.tagName.toLowerCase() : '';
        var txt = (el.textContent || '').trim().replace(/\\s+/g, ' ').substring(0, 30);
        label.textContent = tag + (el.id ? '#' + el.id : '') + (txt ? ' "' + txt + '"' : '');
        label.style.display = 'block';
        label.style.left = r.left + 'px';
        label.style.top = Math.max(0, r.top - 18) + 'px';
        swallow(e);
      }

      function onClick(e) {
        swallow(e);
        finish(buildInfo(e.target));
      }

      function onKeydown(e) {
        if (e.key === 'Escape') { swallow(e); finish(null); }
      }

      function buildInfo(el) {
        if (!el || el.nodeType !== 1) return null;
        return window.__rpaSmartLocators ? window.__rpaSmartLocators(el) : null;
      }

      // \u6302\u5728 window \u6355\u83B7\u7EA7\uFF1A\u5148\u4E8E\u9875\u9762\u81EA\u8EAB\u7684 document \u6355\u83B7\u76D1\u542C\u89E6\u53D1\uFF0C\u9632\u6B62\u70B9\u51FB\u88AB\u7F51\u9875\u811A\u672C\u5403\u6389
      window.addEventListener('mouseover', onMouseOver, true);
      window.addEventListener('mousedown', swallow, true);
      window.addEventListener('click', onClick, true);
      window.addEventListener('keydown', onKeydown, true);
      window.__rpaPickerActive = true;
      // Safety timeout: auto-cancel after 120s
      setTimeout(function() { finish(null); }, 120000);
    });
  }
`;
function buildPickInjectionScript() {
  return `window.__rpaSmartLocators = (${__rpaSmartLocators.toString()});
(${PICKER_SCRIPT})();`;
}
var BrowserManager = class {
  pages = /* @__PURE__ */ new Map();
  extBrowsers = /* @__PURE__ */ new Map();
  // kind -> Playwright Browser（同类型复用实例）
  /** 每类浏览器当前实例用的独立用户目录（换了目录=换了登录态，必须换浏览器实例） */
  extProfile = /* @__PURE__ */ new Map();
  mainWin = null;
  screenshotInterval = null;
  nextId = 1;
  activeId = null;
  // 当前活动页面（网页对象）
  setMainWindow(win) {
    this.mainWin = win;
  }
  // ==================== 真实浏览器接管（CDP） ====================
  /**
   * 用 CDP 接管一个已经带 --remote-debugging-port 启动的真实 Chrome/Edge：
   * 用户浏览器里现有的每个标签页都会登记为一个「网页对象」（含手工新开的标签页），
   * 后续节点即可按 pageId 精确操作它。
   */
  async attachCdp(kind, port) {
    const pw = getPlaywright();
    const browser = await pw.chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    const prev = this.extBrowsers.get(kind);
    if (prev && prev !== browser) {
      try {
        await prev.close();
      } catch {
      }
    }
    this.extBrowsers.set(kind, browser);
    browser.on("disconnected", () => this.dropByBrowser(kind, browser));
    const ctx = browser.contexts()[0] || await browser.newContext();
    ctx.on("page", (page) => {
      this.registerExternalPage(kind, page, browser);
    });
    const pageIds = [];
    for (const page of ctx.pages()) pageIds.push(this.registerExternalPage(kind, page, browser));
    return { pageIds, count: pageIds.length };
  }
  /**
   * 给桌面版自己启动的拾取浏览器里的插件打标（chrome.storage.local.rpaManaged）。
   *
   * 为什么需要：插件会向本地服务上报「我是不是桌面版启动的」，桌面版据此判定拾取发生在
   * 哪个浏览器（mode）。没有这个标记时，桌面版只能靠「有客户端连上了」猜，会把应用自己
   * 启动的内置 Chromium 误报成「你自己的浏览器」。
   * 标记写在该浏览器专用配置的扩展存储里 → 以后同一个浏览器再连上也一直有效（不受应用重启影响）。
   * @returns 是否写入成功（插件 service worker 还没起来时为 false，调用方可稍后重试）
   */
  async markManagedPicker(kind, appId) {
    const browser = this.extBrowsers.get(kind);
    if (!browser || !appId) return false;
    try {
      const ctx = browser.contexts()[0];
      if (!ctx) return false;
      const prefix = `chrome-extension://${appId}/`;
      const sw = (ctx.serviceWorkers() || []).find((s) => String(s.url()).startsWith(prefix));
      if (!sw) return false;
      return !!await sw.evaluate(async () => {
        const ext = globalThis.chrome;
        await ext.storage.local.set({ rpaManaged: true });
        const s = await ext.storage.local.get("rpaManaged");
        return s && s.rpaManaged;
      });
    } catch {
      return false;
    }
  }
  /** 外部浏览器断开：清理该浏览器名下的所有页面 */
  dropByBrowser(kind, browser) {
    if (this.extBrowsers.get(kind) === browser) this.extBrowsers.delete(kind);
    for (const [pid, pe] of this.pages) {
      if (pe.kind === kind && pe.browser === browser) {
        this.pages.delete(pid);
        if (this.activeId === pid) this.activeId = null;
        this.sendToMain("browser:page-closed", { pageId: pid });
      }
    }
  }
  /** 登记一个外部浏览器标签页为受管页面（已登记则返回原 id） */
  registerExternalPage(kind, page, browser) {
    for (const [pid, pe] of this.pages) if (pe.page === page) return pid;
    const id = `page_${this.nextId++}`;
    const url = page.url();
    this.pages.set(id, { id, kind, page, browser, url, title: url });
    this.activeId = id;
    page.on("close", () => {
      if (this.activeId === id) this.activeId = null;
      this.pages.delete(id);
      this.sendToMain("browser:page-closed", { pageId: id });
    });
    page.on("framenavigated", (frame) => {
      try {
        if (page.mainFrame && frame !== page.mainFrame()) return;
      } catch {
      }
      const entry = this.pages.get(id);
      if (entry) entry.url = frame.url();
      this.sendToMain("browser:title-changed", { pageId: id, title: entry?.title || frame.url() });
    });
    Promise.resolve(page.title().catch(() => "")).then((title) => {
      const entry = this.pages.get(id);
      if (entry && title) entry.title = title;
      this.sendToMain("browser:page-opened", { pageId: id, url: entry?.url || url, title: entry?.title || url });
    });
    return id;
  }
  /** 当前网页对象（渲染进程按需查询，取代易失的渲染端变量） */
  getActivePage() {
    const entry = this.activeId ? this.pages.get(this.activeId) : null;
    if (!entry) return null;
    return { pageId: entry.id, url: entry.url, title: entry.title, kind: entry.kind };
  }
  /** 切换当前网页对象 */
  setActivePage(pageId) {
    const entry = this.pages.get(pageId);
    if (!entry) return false;
    this.activeId = pageId;
    if (entry.kind === "internal") {
      this.startScreenshotStream(pageId);
    } else {
      try {
        entry.page?.bringToFront?.();
      } catch {
      }
    }
    this.sendToMain("browser:active-changed", { pageId, url: entry.url, title: entry.title });
    return true;
  }
  /** 把插件拾取来源的标签页匹配成本地网页对象（URL 优先，其次标题） */
  matchPage(info) {
    const norm = (s) => String(s || "").split("#")[0].split("?")[0].replace(/\/+$/, "").toLowerCase();
    const target = norm(info.url || "");
    const list = Array.from(this.pages.values());
    if (target) {
      const hit = list.find((p) => norm(p.url) === target);
      if (hit) return { pageId: hit.id, url: hit.url, title: hit.title };
    }
    if (info.title) {
      const hit = list.find((p) => p.title && p.title === info.title);
      if (hit) return { pageId: hit.id, url: hit.url, title: hit.title };
    }
    return null;
  }
  /** 已登记的某类浏览器页面（用于「不新开标签页」时复用） */
  findPageOfKind(kind, browser) {
    return Array.from(this.pages.values()).find((p) => p.kind === kind && (!browser || p.browser === browser));
  }
  // Open a new browser window (内置窗口 / 系统 Chrome / 系统 Edge)
  async openPage(url, kind = "internal", opts = {}) {
    const id = `page_${this.nextId++}`;
    const timeout = (Number(opts.timeout) || 30) * 1e3;
    const waitUntil = opts.waitUntil || "load";
    if (kind === "chrome" || kind === "edge") {
      try {
        const pw = getPlaywright();
        const profileKey = kind;
        const wantedProfile = String(opts.userDataDir || "").trim();
        let browser = this.extBrowsers.get(kind);
        if (browser && wantedProfile && this.extProfile.get(profileKey) !== wantedProfile) {
          this.extProfile.delete(profileKey);
          try {
            await browser.close();
          } catch {
          }
          browser = void 0;
        }
        if (!browser || !browser.isConnected()) {
          const launchOpts = { channel: kind === "edge" ? "msedge" : "chrome", headless: !!opts.headless };
          const proxy = parseProxy(opts.proxy || "");
          if (proxy) launchOpts.proxy = proxy;
          if (wantedProfile) {
            const ctx2 = await pw.chromium.launchPersistentContext(wantedProfile, { ...launchOpts, acceptDownloads: true });
            browser = ctx2.browser() || ctx2;
          } else {
            browser = await pw.chromium.launch(launchOpts);
          }
          this.extProfile.set(profileKey, wantedProfile);
          this.extBrowsers.set(kind, browser);
          browser.on("disconnected", () => this.dropByBrowser(kind, browser));
        } else if (opts.proxy && parseProxy(opts.proxy)) {
          this.sendToMain("browser:proxy-ignored", { kind, reason: "\u6D4F\u89C8\u5668\u5B9E\u4F8B\u5DF2\u5728\u8FD0\u884C\uFF0C\u4EE3\u7406\u4EC5\u5BF9\u65B0\u542F\u52A8\u7684\u6D4F\u89C8\u5668\u751F\u6548" });
        }
        if (opts.newTab === false) {
          const existing = this.findPageOfKind(kind, browser);
          if (existing) {
            await this.navigateTo(existing.id, url, waitUntil);
            return { pageId: existing.id, title: existing.title, reused: true };
          }
        }
        const ctx = browser.contexts()[0] || await browser.newContext({ acceptDownloads: true });
        const page = await ctx.newPage();
        await page.goto(url, { waitUntil, timeout }).catch(() => {
        });
        let title2 = url;
        try {
          title2 = await page.title();
        } catch {
        }
        this.pages.set(id, { id, kind, page, browser, url, title: title2 });
        this.activeId = id;
        page.on("close", () => {
          if (this.activeId === id) this.activeId = null;
          this.pages.delete(id);
          const remaining = Array.from(this.pages.values()).filter((pe) => pe.kind === kind && pe.browser === browser).length;
          if (remaining === 0) {
            this.extBrowsers.get(kind)?.close().catch(() => {
            });
            this.extBrowsers.delete(kind);
          }
          this.sendToMain("browser:page-closed", { pageId: id });
        });
        this.sendToMain("browser:page-opened", { pageId: id, url, title: title2 });
        return { pageId: id, title: title2 };
      } catch (err) {
        const hint = kind === "edge" ? "\u672A\u627E\u5230 Edge \u6D4F\u89C8\u5668\uFF0C\u8BF7\u786E\u8BA4\u7CFB\u7EDF\u5DF2\u5B89\u88C5" : "\u672A\u627E\u5230 Chrome \u6D4F\u89C8\u5668\uFF0C\u8BF7\u786E\u8BA4\u5DF2\u5B89\u88C5";
        throw new Error(`${hint} (${err.message})`);
      }
    }
    if (opts.newTab === false) {
      const existing = this.findPageOfKind("internal");
      if (existing) {
        await this.navigateTo(existing.id, url, waitUntil);
        return { pageId: existing.id, title: existing.title, reused: true };
      }
    }
    const win = new import_electron.BrowserWindow({
      width: 1280,
      height: 800,
      show: !opts.headless,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: false,
        // 带代理的内置窗口用独立 session：默认 session 是全应用共享的，
        // 在上面 setProxy 会把编辑器自己的请求也走代理
        ...parseProxy(opts.proxy || "") ? { partition: `persist:rpa-page-${id}` } : {}
      }
    });
    const internalProxy = parseProxy(opts.proxy || "");
    if (internalProxy) {
      await win.webContents.session.setProxy({ proxyRules: internalProxy.server }).catch(() => {
      });
    }
    await Promise.race([
      win.loadURL(url),
      new Promise((_, reject) => setTimeout(() => reject(new Error(`\u52A0\u8F7D\u8D85\u65F6(${timeout / 1e3}s)`)), timeout))
    ]).catch((err) => {
      if (!/加载超时/.test(String(err?.message))) throw err;
    });
    if (waitUntil === "networkidle") await new Promise((r) => setTimeout(r, 800));
    const title = win.getTitle() || url;
    this.pages.set(id, { id, kind: "internal", window: win, url, title });
    this.activeId = id;
    win.on("page-title-updated", (_, newTitle) => {
      const page = this.pages.get(id);
      if (page) page.title = newTitle;
      this.sendToMain("browser:title-changed", { pageId: id, title: newTitle });
    });
    win.on("closed", () => {
      if (this.activeId === id) this.activeId = null;
      this.pages.delete(id);
      this.sendToMain("browser:page-closed", { pageId: id });
    });
    this.startScreenshotStream(id);
    this.sendToMain("browser:page-opened", { pageId: id, url, title });
    return { pageId: id, title };
  }
  // Navigate an existing page（waitUntil: load / domcontentloaded / networkidle）
  async navigateTo(pageId, url, waitUntil = "load") {
    const entry = this.pages.get(pageId);
    if (!entry) throw new Error(`Page ${pageId} not found`);
    if (entry.kind !== "internal") {
      await entry.page.goto(url, { waitUntil, timeout: 6e4 }).catch(() => {
      });
      entry.url = url;
      try {
        entry.title = await entry.page.title();
      } catch {
      }
      this.activeId = pageId;
      this.sendToMain("browser:title-changed", { pageId, title: entry.title });
      return;
    }
    await entry.window.loadURL(url);
    entry.url = url;
    if (waitUntil === "networkidle") {
      await new Promise((r) => setTimeout(r, 800));
    } else if (waitUntil === "domcontentloaded") {
      const deadline = Date.now() + 15e3;
      while (Date.now() < deadline) {
        const state = await entry.window.webContents.executeJavaScript("document.readyState").catch(() => "complete");
        if (state !== "loading") break;
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    this.activeId = pageId;
  }
  /**
   * 解析「所在 iframe」：填 name / URL 的一部分 / iframe 元素的 CSS 选择器都可以。
   * 返回 Playwright Frame（与 Page 同一套 locator/$$/evaluate API），没填就返回 Page 本身。
   * 内置窗口走的是 webContents.executeJavaScript，同源 iframe 已有兜底扫描，这里只管外置浏览器。
   */
  async resolveScope(entry, frameSel) {
    const page = entry.page;
    const sel = String(frameSel || "").trim();
    if (!sel) return page;
    try {
      const frame = (page.frames() || []).find((f) => f !== page.mainFrame() && (f.name() === sel || f.url() && f.url().includes(sel)));
      if (frame) return frame;
    } catch {
    }
    const el = await page.locator(toPwSelector(sel, "css")).first().elementHandle({ timeout: 5e3 }).catch(() => null);
    if (el) {
      const cf = await el.contentFrame().catch(() => null);
      if (cf) return cf;
    }
    throw new Error(`\u672A\u627E\u5230 iframe\uFF08${sel}\uFF09\uFF1A\u53EF\u586B iframe \u7684 name\u3001\u7F51\u5740\u7684\u4E00\u90E8\u5206\u6216 CSS \u9009\u62E9\u5668`);
  }
  async click(pageId, selector, clickType = "click", selectorType = "css", index = 1, frameSel) {
    const entry = this.pages.get(pageId);
    if (!entry) throw new Error(`Page ${pageId} not found`);
    if (entry.kind !== "internal") {
      const page = await this.resolveScope(entry, frameSel);
      const target = page.locator(toPwSelector(selector, selectorType)).nth(nth0(index));
      const text = await target.evaluate((el) => (el.textContent || "").trim().substring(0, 100)).catch(() => "");
      const opts = { timeout: 15e3 };
      if (clickType === "dblclick") await target.dblclick(opts);
      else if (clickType === "rightclick") await target.click({ button: "right", timeout: 15e3 });
      else await target.click(opts);
      this.sendToMain("browser:action", { pageId, action: "click", selector, result: { success: true } });
      return { success: true, text };
    }
    const win = entry.window;
    const result = await win.webContents.executeJavaScript(`
      (function() {
        ${FIND_HELPER}
        var nth = ${nth1(index)};
        var el = window.__rpaFind(${JSON.stringify(selector)}, ${JSON.stringify(selectorType)}, nth);
        if (!el) return { success: false, error: 'Element not found: ' + ${JSON.stringify(selector)} + (nth > 1 ? '\uFF08\u8981\u7B2C ' + nth + ' \u4E2A\uFF0C\u8BE5\u9009\u62E9\u5668\u53EA\u5339\u914D ' + window.__rpaMiss(${JSON.stringify(selector)}, ${JSON.stringify(selectorType)}) + ' \u4E2A\uFF09' : ''), matchCount: window.__rpaMiss(${JSON.stringify(selector)}, ${JSON.stringify(selectorType)}) };
        var rect = el.getBoundingClientRect();
        var text = (el.textContent || '').trim().substring(0, 100) || '';
        var ct = ${JSON.stringify(clickType)};
        if (ct === 'click') el.click();
        else if (ct === 'dblclick') el.dispatchEvent(new MouseEvent('dblclick', {bubbles:true}));
        else if (ct === 'rightclick') el.dispatchEvent(new MouseEvent('contextmenu', {bubbles:true}));
        return { success: true, text: text, x: rect.x + rect.width/2, y: rect.y + rect.height/2 };
      })()
    `);
    this.sendToMain("browser:action", { pageId, action: "click", selector, result });
    return result;
  }
  /** 鼠标悬停（悬停后才会出现下拉菜单/提示的页面必备） */
  async hover(pageId, selector, selectorType = "css", index = 1, frameSel) {
    const entry = this.pages.get(pageId);
    if (!entry) throw new Error(`Page ${pageId} not found`);
    if (entry.kind !== "internal") {
      try {
        const page = await this.resolveScope(entry, frameSel);
        const target = page.locator(toPwSelector(selector, selectorType)).nth(nth0(index));
        await target.hover({ timeout: 15e3 });
        this.sendToMain("browser:action", { pageId, action: "hover", selector, result: { success: true } });
        return { success: true };
      } catch (err) {
        return { success: false, error: err.message };
      }
    }
    const result = await entry.window.webContents.executeJavaScript(`
      (function() {
        ${FIND_HELPER}
        var el = window.__rpaFind(${JSON.stringify(selector)}, ${JSON.stringify(selectorType)}, ${nth1(index)});
        if (!el) return { success: false, error: 'Element not found' };
        var rect = el.getBoundingClientRect();
        var opts = { bubbles: true, clientX: rect.x + rect.width / 2, clientY: rect.y + rect.height / 2 };
        el.dispatchEvent(new MouseEvent('mouseover', opts));
        el.dispatchEvent(new MouseEvent('mouseenter', opts));
        el.dispatchEvent(new MouseEvent('mousemove', opts));
        return { success: true };
      })()
    `);
    this.sendToMain("browser:action", { pageId, action: "hover", selector, result });
    return result;
  }
  /** 拖拽：把源元素拖到目标元素位置（Playwright 内置拖拽，内部窗口用鼠标事件模拟） */
  async drag(pageId, source, target, selectorType = "css", sourceIndex = 1, targetIndex = 1, frameSel) {
    const entry = this.pages.get(pageId);
    if (!entry) throw new Error(`Page ${pageId} not found`);
    if (entry.kind !== "internal") {
      try {
        const page = await this.resolveScope(entry, frameSel);
        const from = page.locator(toPwSelector(source, selectorType)).nth(nth0(sourceIndex));
        const to = page.locator(toPwSelector(target, selectorType)).nth(nth0(targetIndex));
        await from.dragTo(to, { timeout: 2e4 });
        this.sendToMain("browser:action", { pageId, action: "drag", selector: source, result: { success: true } });
        return { success: true };
      } catch (err) {
        return { success: false, error: err.message };
      }
    }
    const result = await entry.window.webContents.executeJavaScript(`
      (function() {
        ${FIND_HELPER}
        var from = window.__rpaFind(${JSON.stringify(source)}, ${JSON.stringify(selectorType)}, ${nth1(sourceIndex)});
        var to = window.__rpaFind(${JSON.stringify(target)}, ${JSON.stringify(selectorType)}, ${nth1(targetIndex)});
        if (!from || !to) return { success: false, error: 'Element not found' };
        var r1 = from.getBoundingClientRect(); var r2 = to.getBoundingClientRect();
        var mk = function(type, x, y, el) {
          return new DragEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer: new DataTransfer() });
        };
        var x1 = r1.x + r1.width / 2, y1 = r1.y + r1.height / 2;
        var x2 = r2.x + r2.width / 2, y2 = r2.y + r2.height / 2;
        from.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: x1, clientY: y1 }));
        from.dispatchEvent(mk('dragstart', x1, y1, from));
        from.dispatchEvent(mk('drag', x1, y1, from));
        to.dispatchEvent(mk('dragenter', x2, y2, to));
        to.dispatchEvent(mk('dragover', x2, y2, to));
        to.dispatchEvent(mk('drop', x2, y2, to));
        from.dispatchEvent(mk('dragend', x2, y2, from));
        from.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: x2, clientY: y2 }));
        return { success: true };
      })()
    `);
    this.sendToMain("browser:action", { pageId, action: "drag", selector: source, result });
    return result;
  }
  /**
   * 上传文件：给 <input type=file> 设置本地文件。
   * CDP 接管的真实浏览器也能用（Chrome DevTools Protocol 的 DOM.setFileInputFiles）。
   */
  async uploadFile(pageId, selector, filePaths, selectorType = "css", index = 1, frameSel) {
    const entry = this.pages.get(pageId);
    if (!entry) throw new Error(`Page ${pageId} not found`);
    const files = String(filePaths || "").split(/[;\n]/).map((f) => f.trim()).filter(Boolean);
    if (!files.length) return { success: false, count: 0, error: "\u672A\u63D0\u4F9B\u6587\u4EF6\u8DEF\u5F84" };
    if (entry.kind !== "internal") {
      try {
        const page = await this.resolveScope(entry, frameSel);
        const loc = page.locator(toPwSelector(selector, selectorType));
        await loc.nth(nth0(index)).setInputFiles(files, { timeout: 2e4 });
        this.sendToMain("browser:action", { pageId, action: "upload", selector, result: { success: true } });
        return { success: true, count: files.length };
      } catch (err) {
        return { success: false, count: 0, error: err.message };
      }
    }
    return { success: false, count: 0, error: "\u5185\u7F6E\u6D4F\u89C8\u5668\u7A97\u53E3\u4E0D\u652F\u6301\u6587\u4EF6\u4E0A\u4F20\uFF0C\u8BF7\u7528 Chrome/Edge \u7F51\u9875\u5BF9\u8C61" };
  }
  /**
   * 处理网页弹窗（alert / confirm / prompt）。
   * 从此刻起拦截「下一个」弹窗：确定或取消（可填 prompt 的输入文本）。
   * 返回 handled=false 表示在超时内没有出现弹窗（不算失败）。
   */
  async handleDialog(pageId, action = "accept", promptText = "", timeout = 5e3) {
    const entry = this.pages.get(pageId);
    if (!entry) throw new Error(`Page ${pageId} not found`);
    if (entry.kind === "internal") {
      return { handled: false, error: "\u5185\u7F6E\u6D4F\u89C8\u5668\u7A97\u53E3\u4E0D\u652F\u6301\u7F51\u9875\u5F39\u7A97\u62E6\u622A\uFF0C\u8BF7\u7528 Chrome/Edge \u7F51\u9875\u5BF9\u8C61" };
    }
    const page = entry.page;
    return await new Promise((resolve6) => {
      let done = false;
      const finish = (res) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        page.off?.("dialog", onDialog);
        resolve6(res);
      };
      const onDialog = async (dialog2) => {
        const message = dialog2.message?.() ?? dialog2.message ?? "";
        try {
          if (action === "dismiss") await dialog2.dismiss();
          else await dialog2.accept(promptText === void 0 ? "" : String(promptText));
          this.sendToMain("browser:action", { pageId, action: "dialog", selector: "", result: { success: true } });
          finish({ handled: true, message });
        } catch (err) {
          finish({ handled: false, message, error: err.message });
        }
      };
      const timer = setTimeout(() => finish({ handled: false }), Math.max(500, timeout));
      try {
        page.on("dialog", onDialog);
      } catch (err) {
        finish({ handled: false, error: err.message });
      }
    });
  }
  /** 等待页面加载到指定状态（load / domcontentloaded / networkidle） */
  async waitForLoad(pageId, state = "load", timeout = 3e4) {
    const entry = this.pages.get(pageId);
    if (!entry) throw new Error(`Page ${pageId} not found`);
    const useState = ["load", "domcontentloaded", "networkidle"].includes(String(state)) ? state : "load";
    if (entry.kind !== "internal") {
      try {
        await entry.page.waitForLoadState(useState, { timeout });
        return { success: true, state: useState };
      } catch (err) {
        return { success: false, state: useState, error: err.message };
      }
    }
    try {
      await entry.window.webContents.executeJavaScript("document.readyState");
      return { success: true, state: useState };
    } catch (err) {
      return { success: false, state: useState, error: err.message };
    }
  }
  // Type text into an input field
  async type(pageId, selector, text, delay = 50, selectorType = "css", clearFirst = true, index = 1, frameSel) {
    const entry = this.pages.get(pageId);
    if (!entry) throw new Error(`Page ${pageId} not found`);
    if (entry.kind !== "internal") {
      const page = await this.resolveScope(entry, frameSel);
      const sel = toPwSelector(selector, selectorType);
      const target = page.locator(sel).nth(nth0(index));
      try {
        if (clearFirst === false) {
          await target.focus().catch(() => {
          });
          await target.type(String(text ?? ""), { delay: Number(delay) || 0, timeout: 15e3 });
        } else {
          await target.fill(String(text ?? ""), { timeout: 15e3 });
        }
        this.sendToMain("browser:action", { pageId, action: "type", selector, result: { success: true } });
        return { success: true };
      } catch (err) {
        this.sendToMain("browser:action", { pageId, action: "type", selector, result: { success: false } });
        return { success: false, error: err.message };
      }
    }
    const win = entry.window;
    const result = await win.webContents.executeJavaScript(buildTypeScript(selector, selectorType, String(text ?? ""), clearFirst !== false, index));
    this.sendToMain("browser:action", { pageId, action: "type", selector, result });
    return result;
  }
  /**
   * 选择下拉框：按值 / 文本 / 下标选中一个 <select> 的选项。
   * index = 相似元素组里第几个下拉框（1 起）；元素查找与其它浏览器组件共用同一份 __rpaFind / locator，
   * 所以「取第几个」对下拉框的作用和其它组件完全一致。
   */
  async selectOption(pageId, selector, selectBy = "value", value = "", selectorType = "css", index = 1, frameSel) {
    const entry = this.pages.get(pageId);
    if (!entry) throw new Error(`Page ${pageId} not found`);
    const mode = selectBy === "text" || selectBy === "index" ? selectBy : "value";
    const nth = nth1(index);
    if (entry.kind !== "internal") {
      const page = await this.resolveScope(entry, frameSel);
      const loc = page.locator(toPwSelector(selector, selectorType)).nth(nth0(nth));
      try {
        if (mode === "index") {
          const n = Math.max(0, Math.floor(Number(value)) || 0);
          const opts = loc.locator("option");
          const count = await opts.count();
          if (n >= count) return { success: false, error: `\u4E0B\u6807\u8D85\u51FA\u8303\u56F4\uFF1A\u7B2C ${n} \u4E2A\uFF08\u8BE5\u4E0B\u62C9\u6846\u53EA\u6709 ${count} \u4E2A\u9009\u9879\uFF09` };
          const selectedText2 = String(await opts.nth(n).textContent() || "").trim();
          await loc.selectOption({ index: n }, { timeout: 15e3 });
          this.sendToMain("browser:action", { pageId, action: "select", selector, result: { success: true } });
          return { success: true, selectedText: selectedText2 };
        }
        try {
          if (mode === "text") await loc.selectOption({ label: value }, { timeout: 15e3 });
          else await loc.selectOption({ value }, { timeout: 15e3 });
        } catch (err) {
          const count = await loc.locator("option").count().catch(() => 0);
          return { success: false, error: `\u6CA1\u627E\u5230\u9009\u9879\u300C${value}\u300D\uFF08${mode === "text" ? "\u6309\u6587\u672C" : "\u6309\u503C"}\uFF0C\u8BE5\u4E0B\u62C9\u6846\u6709 ${count} \u4E2A\u9009\u9879\uFF09` };
        }
        const selectedText = await loc.evaluate((el) => el.options[el.selectedIndex] ? (el.options[el.selectedIndex].textContent || "").trim() : "").catch(() => "");
        this.sendToMain("browser:action", { pageId, action: "select", selector, result: { success: true } });
        return { success: true, selectedText };
      } catch (err) {
        return { success: false, error: err.message };
      }
    }
    const result = await entry.window.webContents.executeJavaScript(`
      (function() {
        ${FIND_HELPER}
        var el = window.__rpaFind(${JSON.stringify(selector)}, ${JSON.stringify(selectorType)}, ${nth});
        if (!el) return { success: false, error: '\u672A\u627E\u5230\u5143\u7D20' + (${nth} > 1 ? '\uFF08\u8981\u7B2C ${nth} \u4E2A\uFF0C\u8BE5\u9009\u62E9\u5668\u53EA\u5339\u914D ' + window.__rpaMiss(${JSON.stringify(selector)}, ${JSON.stringify(selectorType)}) + ' \u4E2A\uFF09' : ':' + ${JSON.stringify(selector)}) };
        if (el.tagName !== 'SELECT') return { success: false, error: '\u8FD9\u4E2A\u5143\u7D20\u4E0D\u662F\u4E0B\u62C9\u6846\uFF08' + el.tagName + '\uFF09\uFF1A' + ${JSON.stringify(selector)} };
        var mode = ${JSON.stringify(mode)};
        var val = ${JSON.stringify(value)};
        if (mode === 'index') {
          var i = parseInt(val, 10) || 0;
          if (!el.options[i]) return { success: false, error: '\u4E0B\u6807\u8D85\u51FA\u8303\u56F4\uFF1A\u7B2C ' + i + ' \u4E2A\uFF08\u8BE5\u4E0B\u62C9\u6846\u53EA\u6709 ' + el.options.length + ' \u4E2A\u9009\u9879\uFF09' };
          el.selectedIndex = i;
        } else {
          var opt = null;
          for (var k = 0; k < el.options.length; k++) {
            var o = el.options[k];
            if ((mode === 'text' ? (o.textContent || '').trim() : o.value) === val) { opt = o; break; }
          }
          if (!opt) return { success: false, error: '\u6CA1\u627E\u5230\u9009\u9879\u300C' + val + '\u300D\uFF08' + (mode === 'text' ? '\u6309\u6587\u672C' : '\u6309\u503C') + '\uFF0C\u8BE5\u4E0B\u62C9\u6846\u6709 ' + el.options.length + ' \u4E2A\u9009\u9879\uFF09' };
          el.value = opt.value;
        }
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return { success: true, selectedText: el.options[el.selectedIndex] ? (el.options[el.selectedIndex].textContent || '').trim() : '' };
      })()
    `);
    this.sendToMain("browser:action", { pageId, action: "select", selector, result });
    return result;
  }
  // Extract data from page
  async extract(pageId, selector, attribute = "text", selectorType = "css", extractAll = false, index = 1, frameSel) {
    const entry = this.pages.get(pageId);
    if (!entry) throw new Error(`Page ${pageId} not found`);
    if (entry.kind !== "internal") {
      const page = await this.resolveScope(entry, frameSel);
      const sel = toPwSelector(selector, selectorType);
      try {
        if (attribute === "links") {
          const links = await page.$$eval("a[href]", (as) => as.map((a) => ({ text: (a.textContent || "").trim(), href: a.getAttribute("href") })));
          return { success: true, data: links };
        }
        if (extractAll) {
          const list = await page.$$eval(sel, (els, attr) => els.map((e) => attr === "html" ? e.innerHTML : attr === "text" ? (e.textContent || "").trim() : attr === "value" ? e.value : e.getAttribute(attr)), attribute);
          return { success: true, data: list };
        }
        const el = await page.locator(sel).nth(nth0(index)).elementHandle();
        if (!el) return { success: false, data: null, matchCount: await page.locator(sel).count() };
        let data;
        if (attribute === "text") data = (await el.textContent() || "").trim();
        else if (attribute === "html") data = await el.innerHTML();
        else if (attribute === "value") data = await el.inputValue().catch(() => el.getAttribute("value"));
        else if (attribute === "all") {
          data = await page.$$eval(sel, (es) => es.map((e) => ({ text: (e.textContent || "").trim().substring(0, 200), tag: e.tagName, class: e.className })));
        } else data = await el.getAttribute(attribute);
        return { success: true, data };
      } catch (err) {
        return { success: false, data: null, error: err.message };
      }
    }
    const win = entry.window;
    const result = await win.webContents.executeJavaScript(buildExtractScript(selector, selectorType, attribute, extractAll, index));
    this.sendToMain("browser:action", { pageId, action: "extract", selector, result });
    return result;
  }
  // Execute JavaScript in the page context
  async executeJs(pageId, code) {
    const entry = this.pages.get(pageId);
    if (!entry) throw new Error(`Page ${pageId} not found`);
    try {
      if (entry.kind !== "internal") {
        const result2 = await entry.page.evaluate(code);
        return { success: true, result: result2 };
      }
      const result = await entry.window.webContents.executeJavaScript(code);
      return { success: true, result };
    } catch (err) {
      return { success: false, result: null, error: err.message };
    }
  }
  async screenshot(pageId, opts = {}) {
    const entry = this.pages.get(pageId);
    if (!entry) throw new Error(`Page ${pageId} not found`);
    try {
      if (entry.kind !== "internal") {
        const page = entry.page;
        const loc = opts.selector ? page.locator(toPwSelector(opts.selector, "css")) : null;
        const buf = loc ? await loc.nth(nth0(opts.index)).screenshot({ timeout: 15e3 }) : await page.screenshot({ fullPage: !!opts.fullPage });
        return { success: true, dataUrl: `data:image/png;base64,${buf.toString("base64")}` };
      }
      const win = entry.window;
      if (opts.selector) {
        const rect = await win.webContents.executeJavaScript(buildElementRectScript(String(opts.selector), nth1(opts.index)));
        if (!rect) return { success: false, error: "\u672A\u627E\u5230\u8981\u622A\u53D6\u7684\u5143\u7D20" };
        const image2 = await win.webContents.capturePage(rect);
        return { success: true, dataUrl: `data:image/png;base64,${image2.toPNG().toString("base64")}` };
      }
      if (opts.fullPage) {
        try {
          const dbg = win.webContents.debugger;
          if (!dbg.isAttached()) dbg.attach("1.3");
          const metrics = await dbg.sendCommand("Page.getLayoutMetrics");
          const size = metrics?.contentSize || metrics?.cssContentSize;
          const res = await dbg.sendCommand("Page.captureScreenshot", {
            format: "png",
            captureBeyondViewport: true,
            clip: { x: 0, y: 0, width: Math.ceil(size?.width || 1280), height: Math.ceil(size?.height || 800), scale: 1 }
          });
          if (res?.data) return { success: true, dataUrl: `data:image/png;base64,${res.data}` };
        } catch {
        }
      }
      const image = await win.webContents.capturePage();
      const dataUrl = `data:image/png;base64,${image.toPNG().toString("base64")}`;
      return { success: true, dataUrl };
    } catch (err) {
      return { success: false, error: err.message };
    }
  }
  // 等待元素状态（waitType: visible 可见 / attached 存在（含隐藏） / hidden 消失（不可见，可能还在 DOM） / detached 不存在（已从 DOM 移除））
  async waitForElement(pageId, selector, timeout = 1e4, selectorType = "css", waitType = "visible", index = 1, frameSel) {
    const entry = this.pages.get(pageId);
    if (!entry) throw new Error(`Page ${pageId} not found`);
    if (entry.kind !== "internal") {
      try {
        const state = waitType === "attached" ? "attached" : waitType === "hidden" ? "hidden" : waitType === "detached" ? "detached" : "visible";
        const page = await this.resolveScope(entry, frameSel);
        const loc = page.locator(toPwSelector(selector, selectorType));
        await loc.nth(nth0(index)).waitFor({ timeout, state });
        return { found: true };
      } catch {
        return { found: false };
      }
    }
    const win = entry.window;
    const startTime = Date.now();
    while (Date.now() - startTime < timeout) {
      const state = await win.webContents.executeJavaScript(buildWaitStateScript(selector, selectorType, nth1(index)));
      const want = waitType;
      const ok = want === "attached" ? state.exists : want === "detached" ? !state.exists : want === "hidden" ? !state.visible : state.exists && state.visible;
      if (ok) return { found: true };
      await new Promise((r) => setTimeout(r, 300));
    }
    return { found: false };
  }
  /**
   * 单次即时查元素状态（不等）：存在 / 可见。
   * 「判断元素是否存在」要用它 —— 等待接口在超时为 0 时不会真正查一次，
   * 靠等待拿“现在不存在”的结论并不可靠（真机上会误判成“条件不成立”）。
   */
  async elementState(pageId, selector, selectorType = "css", index = 1, frameSel) {
    const entry = this.pages.get(pageId);
    if (!entry) return { exists: false, visible: false, error: `\u8FD9\u4E2A\u7F51\u9875\u5BF9\u8C61\u5DF2\u7ECF\u4E0D\u5B58\u5728\u4E86\uFF08${pageId}\uFF09\uFF1A\u53EF\u80FD\u6807\u7B7E\u9875\u5DF2\u5173\u95ED\uFF0C\u8BF7\u91CD\u65B0\u9009\u4E00\u4E2A\u9875\u9762` };
    if (entry.kind !== "internal") {
      try {
        const page = await this.resolveScope(entry, frameSel);
        const loc = page.locator(toPwSelector(selector, selectorType)).nth(nth0(index));
        const count = await loc.count();
        if (!count) return { exists: false, visible: false };
        const visible = await loc.isVisible().catch(() => false);
        return { exists: true, visible };
      } catch (err) {
        return { exists: false, visible: false, error: err.message };
      }
    }
    try {
      const win = entry.window;
      const state = await win.webContents.executeJavaScript(buildWaitStateScript(selector, selectorType, nth1(index)));
      return { exists: !!state?.exists, visible: !!state?.visible };
    } catch (err) {
      return { exists: false, visible: false, error: err.message };
    }
  }
  // Start element picking: inject picker into the page, resolve on click / Esc / timeout
  async startPick(pageId) {
    const entry = this.pages.get(pageId);
    if (!entry) return { success: false, error: `\u8FD9\u4E2A\u7F51\u9875\u5BF9\u8C61\u5DF2\u7ECF\u4E0D\u5B58\u5728\u4E86\uFF08${pageId}\uFF09\uFF1A\u53EF\u80FD\u6807\u7B7E\u9875\u5DF2\u5173\u95ED\uFF0C\u8BF7\u91CD\u65B0\u9009\u4E00\u4E2A\u9875\u9762` };
    try {
      if (entry.kind === "internal") {
        entry.window.show();
        entry.window.focus();
      } else await entry.page.bringToFront();
    } catch {
    }
    try {
      const script = buildPickInjectionScript();
      const result = entry.kind === "internal" ? await entry.window.webContents.executeJavaScript(script) : await entry.page.evaluate(script);
      if (!result) return { success: false, cancelled: true };
      return { success: true, element: result };
    } catch (err) {
      return { success: false, cancelled: false, error: err.message };
    }
  }
  // Scroll the page
  async scroll(pageId, direction, amount = 3) {
    const entry = this.pages.get(pageId);
    if (!entry) throw new Error(`Page ${pageId} not found`);
    if (entry.kind !== "internal") {
      const dx = direction === "right" ? 300 * amount : direction === "left" ? -300 * amount : 0;
      const dy = direction === "down" ? 300 * amount : direction === "up" ? -300 * amount : 0;
      await entry.page.mouse.wheel(dx, dy);
      return { success: true };
    }
    const win = entry.window;
    await win.webContents.executeJavaScript(`
      (function() {
        const dx = '${direction}' === 'right' ? 300 * ${amount} : '${direction}' === 'left' ? -300 * ${amount} : 0;
        const dy = '${direction}' === 'down' ? 300 * ${amount} : '${direction}' === 'up' ? -300 * ${amount} : 0;
        window.scrollBy(dx, dy);
      })()
    `);
    return { success: true };
  }
  /**
   * 下载文件（外置浏览器）：先挂好「下一个 download 事件」的监听，再点触发下载的元素，
   * 等下载完成并把文件保存到 savePath。内置窗口不支持（Electron 下载走的是另一套保存对话框）。
   * action 留空 = 只等下载出现（下载已由上一步触发）；「点击并下载」= 先点再等。
   */
  async downloadFile(pageId, opts) {
    const entry = this.pages.get(pageId);
    if (!entry) throw new Error(`Page ${pageId} not found`);
    if (entry.kind === "internal") {
      return { success: false, error: "\u5185\u7F6E\u6D4F\u89C8\u5668\u7A97\u53E3\u4E0D\u652F\u6301\u4E0B\u8F7D\u4FDD\u5B58\uFF0C\u8BF7\u7528 Chrome/Edge \u7F51\u9875\u5BF9\u8C61" };
    }
    if (!opts?.savePath) return { success: false, error: "\u7F3A\u5C11\u4FDD\u5B58\u8DEF\u5F84" };
    const fs8 = await import("node:fs");
    const path9 = await import("node:path");
    const page = entry.page;
    const timeoutMs = Math.max(1, Number(opts.timeoutSec) || 120) * 1e3;
    const waitDownload = (async () => {
      const dl = await page.waitForEvent("download", { timeout: timeoutMs });
      const suggested = dl.suggestedFilename?.() || "download.bin";
      const isDir = String(opts.savePath).endsWith(path9.sep) || String(opts.savePath).endsWith("/") || String(opts.savePath).endsWith("\\");
      const out = isDir ? path9.resolve(opts.savePath, suggested) : path9.resolve(opts.savePath);
      await fs8.promises.mkdir(path9.dirname(out), { recursive: true });
      await dl.saveAs(out);
      return { fileName: suggested, path: out };
    })();
    if (opts.triggerSelector) {
      const scope = await this.resolveScope(entry, opts.frameSel);
      const target = scope.locator(toPwSelector(opts.triggerSelector, opts.triggerSelectorType || "css")).nth(nth0(opts.triggerIndex));
      await target.click({ timeout: 15e3 }).catch((err) => {
        this.sendToMain("browser:action", { pageId, action: "download-click", selector: opts.triggerSelector, result: { success: false, error: err.message } });
      });
    }
    try {
      const r = await waitDownload;
      this.sendToMain("browser:action", { pageId, action: "download", selector: opts.triggerSelector || "", result: { success: true } });
      return { success: true, fileName: r.fileName, path: r.path };
    } catch (err) {
      const msg = /Timeout/i.test(String(err?.message)) ? `\u7B49\u5F85\u4E0B\u8F7D\u8D85\u65F6\uFF08${timeoutMs / 1e3}s\uFF09\uFF1A\u786E\u8BA4\u9875\u9762\u771F\u7684\u89E6\u53D1\u4E86\u6587\u4EF6\u4E0B\u8F7D\uFF0C\u6216\u52A0\u5927\u8D85\u65F6\u65F6\u95F4` : err.message;
      return { success: false, error: msg };
    }
  }
  // Get page HTML
  async getHtml(pageId) {
    const entry = this.pages.get(pageId);
    if (!entry) throw new Error(`Page ${pageId} not found`);
    if (entry.kind !== "internal") return await entry.page.content();
    return await entry.window.webContents.executeJavaScript("document.documentElement.outerHTML");
  }
  // Get all links on page
  async getLinks(pageId) {
    const entry = this.pages.get(pageId);
    if (!entry) throw new Error(`Page ${pageId} not found`);
    if (entry.kind !== "internal") {
      return await entry.page.$$eval("a[href]", (as) => as.map((a) => ({
        text: (a.textContent || "").trim().substring(0, 100) || "",
        href: a.getAttribute("href") || ""
      })));
    }
    return await entry.window.webContents.executeJavaScript(`
      [...document.querySelectorAll('a[href]')].map(a => ({
        text: a.textContent?.trim()?.substring(0, 100) || '',
        href: a.getAttribute('href') || '',
      }))
    `);
  }
  async getFormFields(pageId) {
    const entry = this.pages.get(pageId);
    if (!entry) throw new Error(`Page ${pageId} not found`);
    if (entry.kind !== "internal") {
      return await entry.page.$$eval("input, textarea, select", (els) => els.map((el) => ({
        selector: el.id ? "#" + el.id : el.name ? '[name="' + el.name + '"]' : el.tagName.toLowerCase(),
        type: el.type || el.tagName.toLowerCase(),
        name: el.name || "",
        placeholder: el.placeholder || "",
        value: el.value || ""
      })));
    }
    return await entry.window.webContents.executeJavaScript(`
      [...document.querySelectorAll('input, textarea, select')].map(el => ({
        selector: el.id ? '#' + el.id : el.name ? '[name="' + el.name + '"]' : el.tagName.toLowerCase(),
        type: el.type || el.tagName.toLowerCase(),
        name: el.name || '',
        placeholder: el.placeholder || '',
        value: el.value || '',
      }))
    `);
  }
  // Close a page
  closePage(pageId) {
    const entry = this.pages.get(pageId);
    if (entry) {
      if (this.activeId === pageId) this.activeId = null;
      if (entry.kind === "internal") entry.window.close();
      else entry.page?.close().catch(() => {
      });
      this.pages.delete(pageId);
    }
  }
  // Close all pages
  closeAll() {
    this.activeId = null;
    for (const [, entry] of this.pages) {
      if (entry.kind === "internal") entry.window?.close();
    }
    for (const [, b] of this.extBrowsers) {
      b?.close().catch(() => {
      });
    }
    this.extBrowsers.clear();
    this.pages.clear();
    if (this.screenshotInterval) {
      clearInterval(this.screenshotInterval);
      this.screenshotInterval = null;
    }
  }
  getPages() {
    const list = Array.from(this.pages.values()).map((p) => ({
      id: p.id,
      url: p.url,
      title: p.title,
      kind: p.kind,
      active: p.id === this.activeId
    }));
    return list.sort((a, b) => (b.active ? 1 : 0) - (a.active ? 1 : 0));
  }
  // Send message to main renderer window
  sendToMain(channel, data) {
    if (this.mainWin && !this.mainWin.isDestroyed()) {
      this.mainWin.webContents.send(channel, data);
    }
  }
  // Start periodic screenshot streaming to main window
  startScreenshotStream(pageId) {
    if (this.screenshotInterval) {
      clearInterval(this.screenshotInterval);
    }
    this.screenshotInterval = setInterval(async () => {
      const page = this.pages.get(pageId);
      if (!page || page.kind !== "internal" || !page.window || page.window.isDestroyed()) {
        if (this.screenshotInterval) clearInterval(this.screenshotInterval);
        return;
      }
      try {
        const image = await page.window.webContents.capturePage();
        const dataUrl = `data:image/jpeg;base64,${image.toJPEG(60).toString("base64")}`;
        this.sendToMain("browser:screenshot", { pageId, dataUrl, title: page.title, url: page.url });
      } catch {
      }
    }, 1e3);
  }
};
var browserManager = new BrowserManager();
function registerBrowserIPC(mainWindow2) {
  browserManager.setMainWindow(mainWindow2);
  import_electron.ipcMain.handle("browser:open", async (_, url, kind, opts) => {
    return browserManager.openPage(url, kind || "internal", opts || {});
  });
  import_electron.ipcMain.handle("browser:navigate", async (_, pageId, url, waitUntil) => {
    return browserManager.navigateTo(pageId, url, waitUntil || "load");
  });
  import_electron.ipcMain.handle("browser:click", async (_, pageId, selector, clickType, selectorType, index, frameSel) => {
    return browserManager.click(pageId, selector, clickType, selectorType, nth1(index), frameSel);
  });
  import_electron.ipcMain.handle("browser:type", async (_, pageId, selector, text, delay, selectorType, clearFirst, index, frameSel) => {
    return browserManager.type(pageId, selector, text, delay, selectorType, clearFirst, nth1(index), frameSel);
  });
  import_electron.ipcMain.handle("browser:extract", async (_, pageId, selector, attribute, selectorType, extractAll, index, frameSel) => {
    return browserManager.extract(pageId, selector, attribute, selectorType, extractAll, nth1(index), frameSel);
  });
  import_electron.ipcMain.handle("browser:selectOption", async (_, pageId, selector, selectBy, value, selectorType, index, frameSel) => {
    return browserManager.selectOption(pageId, selector, selectBy || "value", String(value ?? ""), selectorType, nth1(index), frameSel);
  });
  import_electron.ipcMain.handle("browser:executeJs", async (_, pageId, code) => {
    return browserManager.executeJs(pageId, code);
  });
  import_electron.ipcMain.handle("browser:screenshot", async (_, pageId, opts) => {
    return browserManager.screenshot(pageId, opts || {});
  });
  import_electron.ipcMain.handle("browser:waitForElement", async (_, pageId, selector, timeout, selectorType, waitType, index, frameSel) => {
    return browserManager.waitForElement(pageId, selector, timeout, selectorType, waitType || "visible", nth1(index), frameSel);
  });
  import_electron.ipcMain.handle("browser:elementState", async (_, pageId, selector, selectorType, index, frameSel) => {
    return browserManager.elementState(pageId, selector, selectorType || "css", nth1(index), frameSel);
  });
  import_electron.ipcMain.handle("browser:hover", async (_, pageId, selector, selectorType, index, frameSel) => {
    return browserManager.hover(pageId, selector, selectorType, nth1(index), frameSel);
  });
  import_electron.ipcMain.handle("browser:drag", async (_, pageId, source, target, selectorType, sourceIndex, targetIndex, frameSel) => {
    return browserManager.drag(pageId, source, target, selectorType, nth1(sourceIndex), nth1(targetIndex), frameSel);
  });
  import_electron.ipcMain.handle("browser:upload", async (_, pageId, selector, filePaths, selectorType, index, frameSel) => {
    return browserManager.uploadFile(pageId, selector, filePaths, selectorType, nth1(index), frameSel);
  });
  import_electron.ipcMain.handle("browser:download", async (_, pageId, opts) => {
    return browserManager.downloadFile(pageId, opts || {});
  });
  import_electron.ipcMain.handle("browser:handleDialog", async (_, pageId, action, promptText, timeout) => {
    return browserManager.handleDialog(pageId, action === "dismiss" ? "dismiss" : "accept", promptText, timeout);
  });
  import_electron.ipcMain.handle("browser:waitForLoad", async (_, pageId, state, timeout) => {
    return browserManager.waitForLoad(pageId, state || "load", timeout);
  });
  import_electron.ipcMain.handle("browser:startPick", async (_, pageId) => {
    return browserManager.startPick(pageId);
  });
  import_electron.ipcMain.handle("browser:scroll", async (_, pageId, direction, amount) => {
    return browserManager.scroll(pageId, direction, amount);
  });
  import_electron.ipcMain.handle("browser:getHtml", async (_, pageId) => {
    return browserManager.getHtml(pageId);
  });
  import_electron.ipcMain.handle("browser:getLinks", async (_, pageId) => {
    return browserManager.getLinks(pageId);
  });
  import_electron.ipcMain.handle("browser:getFormFields", async (_, pageId) => {
    return browserManager.getFormFields(pageId);
  });
  import_electron.ipcMain.handle("browser:close", async (_, pageId) => {
    browserManager.closePage(pageId);
  });
  import_electron.ipcMain.handle("browser:closeAll", async () => {
    browserManager.closeAll();
  });
  import_electron.ipcMain.handle("browser:getPages", async () => {
    return browserManager.getPages();
  });
  import_electron.ipcMain.handle("browser:setActive", async (_, pageId) => {
    browserManager.setActivePage(pageId);
  });
  import_electron.ipcMain.handle("browser:getActivePage", async () => {
    return browserManager.getActivePage();
  });
  import_electron.ipcMain.handle("browser:attachCdp", async (_, kind, port) => {
    return browserManager.attachCdp(kind, port);
  });
}

// electron/scheduler-manager.ts
var import_electron2 = require("electron");
var fs = __toESM(require("fs"));
var path2 = __toESM(require("path"));
var import_node_cron = __toESM(require_node_cron());

// electron/scheduler-logs.ts
var path = __toESM(require("path"));
var RUN_LOG_MAX = 50;
var RUN_LOG_DIR = "schedule-logs";
var DEFAULT_RETRY_INTERVAL_SECONDS = 30;
function taskLogDir(root, taskId) {
  return path.join(root, RUN_LOG_DIR, taskId);
}
var pad = (n) => String(n).padStart(2, "0");
function logFileName(startedAtIso, attempt) {
  const d = new Date(startedAtIso);
  const valid = !Number.isNaN(d.getTime());
  const stamp = valid ? `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}` : `unknown-${Date.now()}`;
  return `${stamp}-t${Math.max(1, Math.floor(attempt) || 1)}.log`;
}
function localTime(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
function buildLogHeader(o) {
  return [
    "==== Free-RPA \u5B9A\u65F6\u4EFB\u52A1\u8FD0\u884C\u65E5\u5FD7 ====",
    `\u4EFB\u52A1: ${o.taskName}`,
    `\u6D41\u7A0B: ${o.workflowPath}`,
    `\u89E6\u53D1: ${o.trigger}`,
    `\u5F00\u59CB: ${localTime(o.startedAt)}`,
    `\u5C1D\u8BD5: \u7B2C ${o.attempt}/${o.totalAttempts} \u6B21`,
    "====================================",
    ""
  ].join("\n");
}
function buildLogFooter(o) {
  const seconds = Math.max(0, Math.round((o.durationMs || 0) / 100) / 10);
  const lines = [
    "------------------------------------",
    `\u7ED3\u675F: ${localTime(o.endedAt)}`,
    `\u8017\u65F6: ${seconds} \u79D2`,
    `\u7ED3\u679C: ${o.success ? "\u6210\u529F" : "\u5931\u8D25"}${o.message ? ` | ${o.message}` : ""}`
  ];
  if (o.follow) lines.push(`\u540E\u7EED: ${o.follow}`);
  lines.push("");
  return lines.join("\n");
}
function sortRunsNewestFirst(entries) {
  return [...entries].sort((a, b) => (Date.parse(b.startedAt) || 0) - (Date.parse(a.startedAt) || 0));
}
function pruneIndex(entries, max = RUN_LOG_MAX) {
  const sorted = sortRunsNewestFirst(entries);
  const limit = Math.max(1, Math.floor(max) || RUN_LOG_MAX);
  return { kept: sorted.slice(0, limit), removed: sorted.slice(limit) };
}
function isInsideDir(dir, file) {
  const root = path.resolve(dir);
  const target = path.resolve(file);
  const rel = path.relative(root, target);
  return !!rel && !rel.startsWith("..") && !path.isAbsolute(rel);
}
function planRetry(o) {
  const attempt = Math.max(1, Math.floor(o.attempt) || 1);
  if (o.ok) {
    return { consecutiveFailures: 0, nextAttempt: null, delayMs: 0, autoDisable: false, reason: "\u8FD0\u884C\u6210\u529F" };
  }
  const retryTimes = Math.max(0, Math.floor(o.retryTimes || 0));
  const totalAttempts = retryTimes + 1;
  const intervalSeconds = Math.max(1, Math.floor(o.retryIntervalSeconds ?? DEFAULT_RETRY_INTERVAL_SECONDS) || DEFAULT_RETRY_INTERVAL_SECONDS);
  const consecutiveFailures = Math.max(0, Math.floor(o.consecutiveFailures || 0)) + 1;
  if (attempt < totalAttempts) {
    return {
      consecutiveFailures,
      nextAttempt: attempt + 1,
      delayMs: intervalSeconds * 1e3,
      autoDisable: false,
      reason: `\u7B2C ${attempt}/${totalAttempts} \u6B21\u5C1D\u8BD5\u5931\u8D25\uFF0C${intervalSeconds} \u79D2\u540E\u81EA\u52A8\u91CD\u8BD5`
    };
  }
  const disableAfter = Math.max(0, Math.floor(o.disableAfterFailures || 0));
  if (disableAfter > 0 && consecutiveFailures >= disableAfter) {
    return {
      consecutiveFailures,
      nextAttempt: null,
      delayMs: 0,
      autoDisable: true,
      reason: `\u5DF2\u8FDE\u7EED\u5931\u8D25 ${consecutiveFailures} \u6B21\uFF08\u8FBE\u5230\u9608\u503C ${disableAfter}\uFF09\uFF0C\u4EFB\u52A1\u5DF2\u81EA\u52A8\u505C\u7528`
    };
  }
  return {
    consecutiveFailures,
    nextAttempt: null,
    delayMs: 0,
    autoDisable: false,
    reason: totalAttempts > 1 ? `\u91CD\u8BD5\u5DF2\u7528\u5C3D\uFF08\u5171 ${totalAttempts} \u6B21\u5C1D\u8BD5\uFF09` : ""
  };
}

// electron/scheduler-manager.ts
var HARD_TIMEOUT_MS = 2 * 60 * 60 * 1e3;
var SchedulerManager = class {
  tasks = [];
  cronJobs = /* @__PURE__ */ new Map();
  timers = /* @__PURE__ */ new Map();
  running = /* @__PURE__ */ new Set();
  sessions = /* @__PURE__ */ new Map();
  // 运行器窗口 webContents.id -> 会话
  retryTimers = /* @__PURE__ */ new Map();
  // 任务 id -> 待重试定时器
  mainWin = null;
  file = "";
  setMainWindow(win) {
    this.mainWin = win;
  }
  storeFile() {
    if (!this.file) {
      this.file = path2.join(import_electron2.app.getPath("userData"), "schedules.json");
    }
    return this.file;
  }
  load() {
    try {
      const raw = fs.readFileSync(this.storeFile(), "utf-8");
      this.tasks = JSON.parse(raw);
    } catch {
      this.tasks = [];
    }
    return this.tasks;
  }
  persist() {
    try {
      fs.writeFileSync(this.storeFile(), JSON.stringify(this.tasks, null, 2), "utf-8");
    } catch (err) {
      console.error("Failed to save schedules:", err.message);
    }
  }
  start() {
    this.load();
    this.rebuildAllJobs();
  }
  stop() {
    for (const job of this.cronJobs.values()) job.stop();
    this.cronJobs.clear();
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    for (const t of this.retryTimers.values()) clearTimeout(t);
    this.retryTimers.clear();
  }
  rebuildAllJobs() {
    this.stop();
    for (const task of this.tasks) {
      if (task.enabled) this.scheduleTask(task);
    }
  }
  scheduleTask(task) {
    try {
      if (task.type === "daily" || task.type === "weekly") {
        const [h, m] = (task.time || "09:00").split(":").map(Number);
        const dow = task.type === "weekly" ? task.weekday ?? 1 : "*";
        const expr = `${m} ${h} * * ${dow}`;
        if (!import_node_cron.default.validate(expr)) return;
        this.cronJobs.set(task.id, import_node_cron.default.schedule(expr, () => this.trigger(task.id)));
      } else if (task.type === "interval") {
        const ms = Math.max(1, task.minutes || 30) * 6e4;
        const t = setInterval(() => this.trigger(task.id), ms);
        this.timers.set(task.id, t);
      } else if (task.type === "once") {
        const fireAt = task.fireAt ? new Date(task.fireAt).getTime() : 0;
        const diff = fireAt - Date.now();
        if (diff <= 0) {
          task.enabled = false;
          task.lastRun = { at: (/* @__PURE__ */ new Date()).toISOString(), success: false, message: "\u89E6\u53D1\u65F6\u95F4\u5DF2\u8FC7\u671F\uFF0C\u4EFB\u52A1\u81EA\u52A8\u505C\u7528" };
          this.persist();
          return;
        }
        if (diff > 2147483647) {
          const t = setTimeout(() => {
            this.timers.delete(task.id);
            this.scheduleTask(task);
          }, 36e5);
          this.timers.set(task.id, t);
        } else {
          const t = setTimeout(() => {
            this.timers.delete(task.id);
            void this.trigger(task.id);
            task.enabled = false;
            this.persist();
            this.notifyUpdated();
          }, diff);
          this.timers.set(task.id, t);
        }
      } else if (task.type === "cron") {
        const expr = task.cron || "";
        if (!import_node_cron.default.validate(expr)) return;
        this.cronJobs.set(task.id, import_node_cron.default.schedule(expr, () => this.trigger(task.id)));
      }
    } catch (err) {
      console.error(`Failed to schedule task ${task.name}:`, err.message);
    }
  }
  unschedule(taskId) {
    const job = this.cronJobs.get(taskId);
    if (job) {
      job.stop();
      this.cronJobs.delete(taskId);
    }
    const t = this.timers.get(taskId);
    if (t) {
      clearTimeout(t);
      this.timers.delete(taskId);
    }
    const r = this.retryTimers.get(taskId);
    if (r) {
      clearTimeout(r);
      this.retryTimers.delete(taskId);
    }
  }
  notifyUpdated() {
    if (this.mainWin && !this.mainWin.isDestroyed()) {
      this.mainWin.webContents.send("scheduler:updated", this.list());
    }
  }
  list() {
    return this.tasks;
  }
  create(task) {
    const full = {
      ...task,
      id: `sched_${Date.now()}_${Math.floor(Math.random() * 1e4)}`,
      createdAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    this.tasks.push(full);
    this.persist();
    if (full.enabled) this.scheduleTask(full);
    this.notifyUpdated();
    return full;
  }
  update(id, patch) {
    const idx = this.tasks.findIndex((t) => t.id === id);
    if (idx < 0) return null;
    this.tasks[idx] = { ...this.tasks[idx], ...patch, id };
    this.unschedule(id);
    if (this.tasks[idx].enabled) this.scheduleTask(this.tasks[idx]);
    this.persist();
    this.notifyUpdated();
    return this.tasks[idx];
  }
  remove(id) {
    this.unschedule(id);
    this.tasks = this.tasks.filter((t) => t.id !== id);
    try {
      fs.rmSync(this.taskDir(id), { recursive: true, force: true });
    } catch {
    }
    this.persist();
    this.notifyUpdated();
  }
  toggle(id, enabled) {
    return this.update(id, { enabled });
  }
  // ==================== 运行日志归档 ====================
  /** 日志根目录就是 userData（目录名 schedule-logs 由 taskLogDir 拼一次，别再重一层） */
  logRoot() {
    return import_electron2.app.getPath("userData");
  }
  /** schedule-logs 本身；读日志的越界边界就用它，不是整个 userData */
  logDirRoot() {
    return path2.join(this.logRoot(), RUN_LOG_DIR);
  }
  taskDir(taskId) {
    return taskLogDir(this.logRoot(), taskId);
  }
  indexPath(taskId) {
    return path2.join(this.taskDir(taskId), "runs.json");
  }
  readIndex(taskId) {
    try {
      const raw = fs.readFileSync(this.indexPath(taskId), "utf-8");
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  /** 写索引并按上限裁剪：被裁掉的条目，连日志文件一起删 */
  writeIndex(taskId, entries) {
    const { kept, removed } = pruneIndex(entries, RUN_LOG_MAX);
    const dir = this.taskDir(taskId);
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(this.indexPath(taskId), JSON.stringify(sortRunsNewestFirst(kept), null, 2), "utf-8");
    } catch {
    }
    for (const r of removed) {
      try {
        fs.rmSync(path2.join(dir, r.file), { force: true });
      } catch {
      }
    }
  }
  upsertIndex(taskId, entry) {
    const all = this.readIndex(taskId).filter((e) => e.file !== entry.file);
    all.push(entry);
    this.writeIndex(taskId, all);
  }
  writeLogFile(file, text) {
    try {
      fs.writeFileSync(file, text, "utf-8");
    } catch {
    }
  }
  appendToLog(session, line) {
    try {
      fs.appendFileSync(session.file, `${(/* @__PURE__ */ new Date()).toISOString()} ${line}
`, "utf-8");
    } catch {
    }
  }
  /** 运行器窗口的逐行日志（runner:log）落到本次会话的日志文件里 */
  appendLog(senderId, line) {
    const session = this.sessions.get(senderId);
    if (!session) return false;
    this.appendToLog(session, String(line ?? ""));
    return true;
  }
  startSession(task, attempt, totalAttempts, trigger) {
    const startedAt = (/* @__PURE__ */ new Date()).toISOString();
    const dir = this.taskDir(task.id);
    const fileName = logFileName(startedAt, attempt);
    const session = {
      taskId: task.id,
      attempt,
      totalAttempts,
      trigger,
      startedAt,
      dir,
      enabledAtStart: task.enabled,
      file: path2.join(dir, fileName),
      fileName
    };
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch {
    }
    this.writeLogFile(session.file, buildLogHeader({
      taskName: task.name,
      workflowPath: task.workflowPath,
      trigger,
      startedAt,
      attempt,
      totalAttempts
    }));
    this.upsertIndex(task.id, { file: fileName, startedAt, attempt, totalAttempts });
    return session;
  }
  /** 一次尝试收尾：写结论、更新任务状态、决定重试还是停下 */
  finalizeAttempt(task, session, success, message, opts = {}) {
    let plan = planRetry({
      ok: success,
      attempt: session.attempt,
      retryTimes: task.retryTimes,
      retryIntervalSeconds: task.retryIntervalSeconds,
      consecutiveFailures: task.consecutiveFailures,
      disableAfterFailures: task.disableAfterFailures
    });
    if (!success && opts.allowRetry === false) {
      plan = { ...plan, nextAttempt: null, delayMs: 0, reason: "\u8FD0\u884C\u5668\u7A97\u53E3\u88AB\u5173\u95ED\uFF0C\u672C\u6B21\u4E0D\u81EA\u52A8\u91CD\u8BD5" };
    }
    const endedAt = (/* @__PURE__ */ new Date()).toISOString();
    const durationMs = Math.max(0, Date.parse(endedAt) - Date.parse(session.startedAt));
    const follow = plan.nextAttempt ? `\u5C06\u5728 ${Math.round(plan.delayMs / 1e3)} \u79D2\u540E\u81EA\u52A8\u91CD\u8BD5\uFF08\u7B2C ${plan.nextAttempt}/${session.totalAttempts} \u6B21\u5C1D\u8BD5\uFF09` : plan.autoDisable ? "\u4EFB\u52A1\u5DF2\u81EA\u52A8\u505C\u7528" : "";
    try {
      fs.appendFileSync(session.file, buildLogFooter({ endedAt, durationMs, success, message, follow }), "utf-8");
    } catch {
    }
    this.upsertIndex(task.id, {
      file: session.fileName,
      startedAt: session.startedAt,
      endedAt,
      success,
      message,
      attempt: session.attempt,
      totalAttempts: session.totalAttempts
    });
    task.consecutiveFailures = plan.consecutiveFailures;
    task.lastRun = {
      at: endedAt,
      success,
      message,
      attempt: session.attempt,
      totalAttempts: session.totalAttempts,
      durationMs,
      logFile: session.fileName
    };
    if (plan.autoDisable) {
      task.enabled = false;
      this.unschedule(task.id);
    }
    this.running.delete(task.id);
    this.persist();
    this.notifyUpdated();
    this.notifyResult(task, success, message, plan);
    if (this.mainWin && !this.mainWin.isDestroyed()) {
      const tail = !success && plan.reason ? `\uFF08${plan.reason}\uFF09` : "";
      this.mainWin.webContents.send("workflow-log", `\u23F0 \u5B9A\u65F6\u4EFB\u52A1\u300C${task.name}\u300D\u8FD0\u884C${success ? "\u6210\u529F" : "\u5931\u8D25"}\uFF1A${message}${tail}`);
    }
    if (plan.nextAttempt) this.scheduleRetry(task, plan.nextAttempt, plan.delayMs, session.enabledAtStart);
  }
  scheduleRetry(task, nextAttempt, delayMs, expectedEnabled) {
    const prev = this.retryTimers.get(task.id);
    if (prev) clearTimeout(prev);
    const t = setTimeout(() => {
      this.retryTimers.delete(task.id);
      const cur = this.tasks.find((x) => x.id === task.id);
      if (!cur) return;
      const selfDisabled = cur.type === "once";
      if (cur.enabled !== expectedEnabled && !selfDisabled) {
        if (this.mainWin && !this.mainWin.isDestroyed()) {
          this.mainWin.webContents.send("workflow-log", `\u23F0 \u5B9A\u65F6\u4EFB\u52A1\u300C${cur.name}\u300D\u7684\u81EA\u52A8\u91CD\u8BD5\u5DF2\u53D6\u6D88\uFF08\u4EFB\u52A1\u5DF2\u88AB\u505C\u7528\uFF09`);
        }
        return;
      }
      void this.trigger(cur.id, nextAttempt, "\u5931\u8D25\u91CD\u8BD5");
    }, Math.max(1e3, delayMs));
    this.retryTimers.set(task.id, t);
  }
  notifyResult(task, success, message, plan) {
    if (success) return;
    try {
      if (!import_electron2.Notification.isSupported()) return;
      const title = plan.autoDisable ? `\u26D4 \u5B9A\u65F6\u4EFB\u52A1\u5DF2\u505C\u7528\uFF1A${task.name}` : `\u26A0\uFE0F \u5B9A\u65F6\u4EFB\u52A1\u5931\u8D25\uFF1A${task.name}`;
      const body = [plan.reason, message].filter(Boolean).join("\n");
      new import_electron2.Notification({ title, body: String(body).slice(0, 300) }).show();
    } catch {
    }
  }
  /** 某个任务的运行记录（含目录，界面要能一键打开） */
  listRunLogs(taskId) {
    return { dir: this.taskDir(taskId), runs: sortRunsNewestFirst(this.readIndex(taskId)) };
  }
  /** 读日志正文：只允许读日志根目录内的文件 */
  readRunLog(filePath) {
    const p = String(filePath || "");
    if (!p || !isInsideDir(this.logDirRoot(), p)) {
      return { ok: false, error: "\u53EA\u80FD\u67E5\u770B\u5B9A\u65F6\u4EFB\u52A1\u65E5\u5FD7\u76EE\u5F55\u91CC\u7684\u6587\u4EF6" };
    }
    try {
      const stat = fs.statSync(p);
      if (stat.size > 2 * 1024 * 1024) {
        const size = 512 * 1024;
        const fd = fs.openSync(p, "r");
        const buf = Buffer.alloc(size);
        const read = fs.readSync(fd, buf, 0, size, stat.size - size);
        fs.closeSync(fd);
        return { ok: true, content: `\u2026\uFF08\u65E5\u5FD7\u5171 ${(stat.size / 1024).toFixed(0)} KB\uFF0C\u53EA\u663E\u793A\u6700\u540E ${size / 1024} KB\uFF09
${buf.toString("utf-8", 0, read)}` };
      }
      return { ok: true, content: fs.readFileSync(p, "utf-8") };
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  }
  clearRunLogs(taskId) {
    if (this.running.has(taskId)) {
      return { ok: false, removed: 0, error: "\u4EFB\u52A1\u6B63\u5728\u8FD0\u884C\uFF0C\u7B49\u8FD9\u6B21\u8DD1\u5B8C\u518D\u6E05\u65E5\u5FD7" };
    }
    const dir = this.taskDir(taskId);
    let removed = 0;
    for (const e of this.readIndex(taskId)) {
      try {
        fs.rmSync(path2.join(dir, e.file), { force: true });
        removed++;
      } catch {
      }
    }
    try {
      fs.writeFileSync(this.indexPath(taskId), "[]", "utf-8");
    } catch {
    }
    return { ok: true, removed };
  }
  revealRunLogs(taskId) {
    const dir = this.taskDir(taskId);
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch {
    }
    try {
      import_electron2.shell.openPath(dir);
    } catch {
      return false;
    }
    return true;
  }
  // ==================== 触发与运行 ====================
  // 触发一次运行（定时到点 / 手动立即运行 / 失败重试）
  async trigger(taskId, attempt = 1, trigger = "\u5B9A\u65F6\u89E6\u53D1") {
    const task = this.tasks.find((t) => t.id === taskId);
    if (!task) return { success: false, message: "\u4EFB\u52A1\u4E0D\u5B58\u5728" };
    if (this.running.has(taskId)) {
      return { success: false, message: "\u8BE5\u4EFB\u52A1\u5DF2\u5728\u8FD0\u884C\u4E2D\uFF0C\u672C\u6B21\u8DF3\u8FC7" };
    }
    const pendingRetry = this.retryTimers.get(taskId);
    if (pendingRetry) {
      clearTimeout(pendingRetry);
      this.retryTimers.delete(taskId);
    }
    const retryTimes = Math.max(0, Math.floor(task.retryTimes || 0));
    const totalAttempts = retryTimes + 1;
    let workflowJson;
    try {
      workflowJson = fs.readFileSync(task.workflowPath, "utf-8");
    } catch (err) {
      const message = `\u8BFB\u53D6\u6D41\u7A0B\u6587\u4EF6\u5931\u8D25: ${err.message}`;
      const session2 = this.startSession(task, attempt, totalAttempts, trigger);
      this.appendToLog(session2, `[\u8C03\u5EA6\u5668] ${message}`);
      this.finalizeAttempt(task, session2, false, message);
      return { success: false, message };
    }
    this.running.add(taskId);
    const session = this.startSession(task, attempt, totalAttempts, trigger);
    const runner = new import_electron2.BrowserWindow({
      show: false,
      width: 900,
      height: 640,
      webPreferences: {
        preload: path2.join(__dirname, "preload.js"),
        contextIsolation: true,
        nodeIntegration: false
      }
    });
    runner.once("ready-to-show", () => {
      if (!runner.isDestroyed()) runner.showInactive();
    });
    const wcId = runner.webContents.id;
    this.sessions.set(wcId, session);
    let crashed = false;
    runner.webContents.on("render-process-gone", () => {
      crashed = true;
    });
    const isDev = !!process.env.VITE_DEV_SERVER_URL || process.env.NODE_ENV === "development";
    if (isDev) {
      const base = process.env.VITE_DEV_SERVER_URL || "http://localhost:5173";
      await runner.loadURL(`${base}?autorun=1&taskId=${taskId}`);
    } else {
      await runner.loadFile(path2.join(__dirname, "../dist/index.html"), {
        query: { autorun: "1", taskId }
      });
    }
    const guard = setTimeout(() => {
      if (this.running.has(taskId)) {
        this.finishRun(wcId, false, `\u8FD0\u884C\u8D85\u8FC7 ${HARD_TIMEOUT_MS / 36e5} \u5C0F\u65F6\u88AB\u5F3A\u5236\u7EC8\u6B62`);
      }
    }, HARD_TIMEOUT_MS);
    runner.on("closed", () => {
      clearTimeout(guard);
      const still = this.sessions.get(wcId);
      if (!still) return;
      this.sessions.delete(wcId);
      const cur = this.tasks.find((t) => t.id === still.taskId);
      if (!cur) {
        this.running.delete(still.taskId);
        return;
      }
      this.finalizeAttempt(cur, still, false, crashed ? "\u8FD0\u884C\u5668\u6E32\u67D3\u8FDB\u7A0B\u5D29\u6E83" : "\u8FD0\u884C\u5668\u7A97\u53E3\u88AB\u5173\u95ED\uFF0C\u672C\u6B21\u672A\u5B8C\u6210", {
        allowRetry: crashed
      });
    });
    return { success: true, message: attempt > 1 ? `\u5DF2\u89E6\u53D1\u7B2C ${attempt}/${totalAttempts} \u6B21\u5C1D\u8BD5` : "\u5DF2\u89E6\u53D1" };
  }
  // 运行器窗口查询要执行的内容
  getRunInfo(senderId) {
    const session = this.sessions.get(senderId);
    if (!session) return null;
    const task = this.tasks.find((t) => t.id === session.taskId);
    if (!task) return null;
    try {
      const title = session.totalAttempts > 1 ? `${task.name}\uFF08\u7B2C ${session.attempt}/${session.totalAttempts} \u6B21\u5C1D\u8BD5\uFF09` : task.name;
      return { title, workflowJson: fs.readFileSync(task.workflowPath, "utf-8") };
    } catch {
      return null;
    }
  }
  // 运行结束回调（由运行器窗口或超时守卫触发）
  finishRun(senderId, success, message) {
    const session = this.sessions.get(senderId);
    this.sessions.delete(senderId);
    const win = import_electron2.BrowserWindow.getAllWindows().find((w) => w.webContents.id === senderId);
    if (win && !win.isDestroyed()) win.close();
    if (!session) return;
    const task = this.tasks.find((t) => t.id === session.taskId);
    if (!task) {
      this.running.delete(session.taskId);
      return;
    }
    this.finalizeAttempt(task, session, success, message);
  }
};
var schedulerManager = new SchedulerManager();
function registerSchedulerIPC(mainWindow2) {
  schedulerManager.setMainWindow(mainWindow2);
  import_electron2.ipcMain.handle("scheduler:list", () => schedulerManager.list());
  import_electron2.ipcMain.handle("scheduler:create", (_, task) => schedulerManager.create(task));
  import_electron2.ipcMain.handle("scheduler:update", (_, id, patch) => schedulerManager.update(id, patch));
  import_electron2.ipcMain.handle("scheduler:remove", (_, id) => schedulerManager.remove(id));
  import_electron2.ipcMain.handle("scheduler:toggle", (_, id, enabled) => schedulerManager.toggle(id, enabled));
  import_electron2.ipcMain.handle("scheduler:run-now", async (_, id) => schedulerManager.trigger(id, 1, "\u624B\u52A8\u8FD0\u884C"));
  import_electron2.ipcMain.handle("scheduler:logs", (_, id) => schedulerManager.listRunLogs(id));
  import_electron2.ipcMain.handle("scheduler:read-log", (_, file) => schedulerManager.readRunLog(file));
  import_electron2.ipcMain.handle("scheduler:clear-logs", (_, id) => schedulerManager.clearRunLogs(id));
  import_electron2.ipcMain.handle("scheduler:reveal-logs", (_, id) => schedulerManager.revealRunLogs(id));
}

// electron/desktop-powershell.ts
var CURSOR_PINVOKE = `Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y); [DllImport("user32.dll")] public static extern void mouse_event(uint f,uint dx,uint dy,uint d,int e);' -Name U -Namespace W; `;
function buildClickScript(opts) {
  const x = Math.round(Number(opts.x) || 0);
  const y = Math.round(Number(opts.y) || 0);
  const button = opts.button || "left";
  const clickType = opts.clickType || "click";
  const moveOnly = button === "none" || clickType === "move";
  const down = button === "right" ? 8 : button === "middle" ? 32 : 2;
  const up = button === "right" ? 16 : button === "middle" ? 64 : 4;
  const clicks = Math.max(1, Math.round(Number(opts.clickCount) || (clickType === "dblclick" ? 2 : 1)));
  const duration = Math.max(0, Number(opts.duration) || 0);
  let move = `[W.U]::SetCursorPos(${x},${y}); Start-Sleep -Milliseconds 60; `;
  if (duration > 0 && opts.from) {
    const steps = Math.min(60, Math.max(6, Math.round(duration / 16)));
    const perStep = Math.max(1, Math.round(duration / steps));
    const lines = [];
    for (let i = 1; i <= steps; i++) {
      const px = Math.round(opts.from.x + (x - opts.from.x) * i / steps);
      const py = Math.round(opts.from.y + (y - opts.from.y) * i / steps);
      lines.push(`[W.U]::SetCursorPos(${px},${py}); Start-Sleep -Milliseconds ${perStep};`);
    }
    move = lines.join(" ");
  }
  const clicksPs = moveOnly ? "" : Array.from(
    { length: clicks },
    () => `[W.U]::mouse_event(${down},0,0,0,0); Start-Sleep -Milliseconds 50; [W.U]::mouse_event(${up},0,0,0,0); Start-Sleep -Milliseconds 50;`
  ).join(" ");
  return CURSOR_PINVOKE + move + clicksPs;
}
function buildScrollScript(opts) {
  const direction = String(opts.direction || "down").toLowerCase();
  const amount = Math.max(1, Math.round(Number(opts.amount) || 3));
  const horizontal = direction === "left" || direction === "right";
  const notches = horizontal ? direction === "right" ? amount : -amount : direction === "up" ? amount : -amount;
  const flag = horizontal ? "0x1000" : "0x800";
  const hasPos = opts.x !== void 0 && opts.y !== void 0 && Number(opts.x) !== 0 && Number(opts.y) !== 0;
  const move = hasPos ? `[W.U]::SetCursorPos(${Math.round(Number(opts.x))},${Math.round(Number(opts.y))}); Start-Sleep -Milliseconds 80; ` : "";
  return CURSOR_PINVOKE + move + `[W.U]::mouse_event(${flag},0,0,${notches * 120},0);`;
}
function buildCursorPosScript() {
  return `Add-Type -AssemblyName System.Windows.Forms; $p = [System.Windows.Forms.Cursor]::Position; "$($p.X),$($p.Y)"`;
}
var WINDOW_CSHARP = `
using System;
using System.Text;
using System.Runtime.InteropServices;
public class RpaWin {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int c);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowTextLength(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
  static IntPtr found = IntPtr.Zero;
  static string needle = "";
  public static IntPtr Find(string part) {
    found = IntPtr.Zero; needle = part.ToLower();
    EnumWindows(delegate(IntPtr h, IntPtr l) {
      int len = GetWindowTextLength(h);
      if (len == 0) return true;
      var sb = new StringBuilder(len + 2);
      GetWindowText(h, sb, sb.Capacity);
      if (sb.ToString().ToLower().IndexOf(needle) >= 0) {
        if (IsWindowVisible(h)) { found = h; return false; }
        if (found == IntPtr.Zero) found = h;
      }
      return true;
    }, IntPtr.Zero);
    return found;
  }
  public static bool Close(IntPtr h) { return PostMessage(h, 0x0010, IntPtr.Zero, IntPtr.Zero); }
}`;
var SHOW_WINDOW_CMD = { maximize: 3, minimize: 6, restore: 9 };
function buildWindowScript(action, title) {
  const act = String(action || "maximize").toLowerCase();
  const safeTitle = String(title || "").replace(/'/g, "''");
  const actionPs = act === "close" ? `$ok = [RpaWin]::Close($h)` : `if ([RpaWin]::IsIconic($h)) { [RpaWin]::ShowWindow($h, 9) | Out-Null }
  $ok = [RpaWin]::ShowWindow($h, ${SHOW_WINDOW_CMD[act] ?? 3})
  ${act === "activate" ? "[RpaWin]::SetForegroundWindow($h) | Out-Null" : ""}`;
  return `Add-Type -TypeDefinition @'
${WINDOW_CSHARP}
'@ -Language CSharp;
$h = [RpaWin]::Find('${safeTitle}');
if ($h -eq [IntPtr]::Zero) { 'NOT_FOUND' } else {
  ${actionPs}
  if ($ok) { 'OK' } else { 'FAILED' }
}`;
}
function parseWindowResult(out) {
  const text = String(out || "");
  if (text.includes("NOT_FOUND")) return { ok: false, error: "not-found" };
  if (text.includes("FAILED")) return { ok: false, error: "failed" };
  return { ok: true };
}

// electron/pick-server.ts
var http = __toESM(require("http"));
var fs2 = __toESM(require("fs"));
var path3 = __toESM(require("path"));
var PICK_PORT = 27419;
var PICK_BASE = `http://127.0.0.1:${PICK_PORT}`;
var PickBridge = class {
  waiters = /* @__PURE__ */ new Map();
  pending = /* @__PURE__ */ new Map();
  seen = /* @__PURE__ */ new Map();
  seq = 0;
  /** 是否有插件正在等待指令（即插件已启用、页面已打开） */
  isConnected() {
    return this.waiters.size > 0 || Date.now() - this.lastSeenAt() < 3e4;
  }
  lastSeenAt() {
    let at = 0;
    for (const c of this.seen.values()) at = Math.max(at, c.lastSeen);
    return at;
  }
  status() {
    const now = Date.now();
    return {
      connected: this.isConnected(),
      // 真正正在长轮询、能立刻接指令的插件数（connected 含 30 秒内的「最近出现过」，关掉浏览器后仍为 true）
      waiters: this.waiters.size,
      clients: Array.from(this.seen.values()).filter((c) => now - c.lastSeen < 6e4)
    };
  }
  /**
   * 插件侧调用：挂起等待指令（最长 timeoutMs），超时返回 null 让插件重新轮询。
   * @param whenCancelled 注册取消回调：调用方在自己的 HTTP 连接断开时调它，
   *   否则浏览器被关掉后那次 poll 会变成 25 秒的「僵尸等待」，桌面版会把指令投进黑洞、
   *   一直等到超时（用户点了拾取后几分钟毫无反应）。
   */
  poll(id, info, timeoutMs = 25e3, whenCancelled) {
    const clientId = String(id || "unknown");
    const clientInfo = {
      id: clientId,
      browser: info.browser || "",
      url: info.url || "",
      title: info.title || "",
      lastSeen: Date.now(),
      ...typeof info.managed === "boolean" ? { managed: info.managed } : {}
    };
    this.seen.set(clientId, clientInfo);
    const previous = this.waiters.get(clientId);
    if (previous) {
      clearTimeout(previous.timer);
      previous.resolve(null);
    }
    return new Promise((resolve6) => {
      const waiter = {
        id: clientId,
        info: clientInfo,
        resolve: resolve6,
        timer: setTimeout(() => {
          this.waiters.delete(clientId);
          resolve6(null);
        }, timeoutMs)
      };
      whenCancelled?.(() => {
        if (this.waiters.get(clientId) !== waiter) return;
        clearTimeout(waiter.timer);
        this.waiters.delete(clientId);
        resolve6(null);
      });
      this.waiters.set(clientId, waiter);
    });
  }
  /** 插件侧调用：回传指令执行结果 */
  reply(id, reply) {
    const clientId = String(id || "unknown");
    const info = this.seen.get(clientId);
    if (info) {
      info.lastSeen = Date.now();
      if (typeof reply.managed === "boolean") info.managed = reply.managed;
    }
    const item = this.pending.get(clientId);
    if (!item) return false;
    clearTimeout(item.timer);
    this.pending.delete(clientId);
    item.resolve({ ok: !!reply.ok, data: reply.data, error: reply.error });
    return true;
  }
  takeWaiter(hintUrl) {
    const all = Array.from(this.waiters.values());
    if (!all.length) return null;
    const norm = (s) => String(s || "").split("#")[0].split("?")[0].replace(/\/+$/, "").toLowerCase();
    const want = norm(hintUrl || "");
    let chosen = want ? all.find((w) => norm(w.info.url) === want) : void 0;
    if (!chosen && want) {
      try {
        const wantHost = want ? new URL(want).host : "";
        chosen = wantHost ? all.find((w) => {
          try {
            return new URL(norm(w.info.url)).host === wantHost;
          } catch {
            return false;
          }
        }) : void 0;
      } catch {
      }
    }
    if (!chosen) chosen = all.sort((a, b) => b.info.lastSeen - a.info.lastSeen)[0];
    this.waiters.delete(chosen.id);
    clearTimeout(chosen.timer);
    return chosen;
  }
  /**
   * 桌面版调用：把指令投递给正在等待的插件。
   *
   * 【坑】hintUrl 有两个用途，缺一不可：
   *   1. 挑一个「正开着这个页面」的插件实例（下面 takeWaiter）
   *   2. **随指令一起发给插件** —— 插件要靠它判断目标页在不在自己这个浏览器里，
   *      找不到就如实标注「已改用当前标签」。以前只做了 1，插件收到的 cmd 里没有 hintUrl，
   *      于是永远按「没指定目标页」处理：静默拾取当前活动标签，桌面版把不相干的页面
   *      绑成「当前网页对象」。
   */
  async send(cmd, opts = {}) {
    const { timeoutMs = 13e4, waitForClientMs = 3e3 } = opts;
    let waiter = this.takeWaiter(opts.hintUrl);
    const deadline = Date.now() + waitForClientMs;
    while (!waiter && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 200));
      waiter = this.takeWaiter(opts.hintUrl);
    }
    if (!waiter) {
      return { ok: false, noClient: true, error: "\u62FE\u53D6\u63D2\u4EF6\u672A\u8FDE\u63A5\uFF1A\u8BF7\u5728\u6D4F\u89C8\u5668\u6269\u5C55\u9875\u786E\u8BA4\u300CFree-RPA \u5143\u7D20\u62FE\u53D6\u5668\u300D\u5DF2\u542F\u7528\uFF0C\u5E76\u4FDD\u6301\u81F3\u5C11\u4E00\u4E2A\u7F51\u9875\u6807\u7B7E\u6253\u5F00" };
    }
    const id = waiter.id;
    const requestId = `cmd_${++this.seq}`;
    const result = new Promise((resolve6) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve6({ ok: false, error: "\u62FE\u53D6\u8D85\u65F6\uFF08\u53EF\u5728\u7F51\u9875\u4E0A\u6309 Esc \u53D6\u6D88\u540E\u91CD\u8BD5\uFF09" });
      }, timeoutMs);
      this.pending.set(id, { resolve: resolve6, timer });
    });
    const hintUrl = String(opts.hintUrl || "").trim();
    waiter.resolve({ requestId, ...cmd, ...hintUrl ? { hintUrl } : {} });
    const reply = await result;
    return { ...reply, clientId: id, managed: this.seen.get(id)?.managed };
  }
};
function readBody(req) {
  return new Promise((resolve6) => {
    let body = "";
    req.on("data", (c) => {
      body += c;
    });
    req.on("end", () => resolve6(body));
    req.on("error", () => resolve6(""));
  });
}
function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(body);
}
function sendFile(res, filePath, contentType, download = false) {
  try {
    const stat = fs2.statSync(filePath);
    res.writeHead(200, {
      "Content-Type": contentType,
      "Content-Length": String(stat.size),
      "Cache-Control": "no-store, no-cache, must-revalidate",
      ...download ? { "Content-Disposition": `attachment; filename="${path3.basename(filePath)}"` } : {}
    });
    fs2.createReadStream(filePath).pipe(res);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("not ready");
  }
}
var bridgeCache = /* @__PURE__ */ new WeakMap();
function server_bridge(options) {
  if (options.bridge) return options.bridge;
  let b = bridgeCache.get(options);
  if (!b) {
    b = new PickBridge();
    bridgeCache.set(options, b);
  }
  return b;
}
function readUpdateManifest(hostDir) {
  try {
    const xmlPath = path3.join(hostDir, "updates.xml");
    if (!fs2.existsSync(xmlPath)) return null;
    const xml = fs2.readFileSync(xmlPath, "utf-8");
    const appId = (xml.match(/appid="([a-p]+)"/) || [])[1] || "";
    const update = xml.match(/<updatecheck([^>]*)\/?>/i);
    const attrs = update ? update[1] : "";
    const version = (attrs.match(/version="([^"]+)"/) || [])[1] || "";
    const codebase = (attrs.match(/codebase="([^"]+)"/) || [])[1] || "";
    if (!appId || !version || !codebase) return null;
    return { appId, version, codebase };
  } catch {
    return null;
  }
}
function createPickServer(options) {
  const port = options.port || PICK_PORT;
  let listening = false;
  const server = http.createServer(async (req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Headers", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }
    let pathname = "/";
    try {
      pathname = new URL(req.url || "/", `http://127.0.0.1:${port}`).pathname;
    } catch {
      pathname = (req.url || "/").split("?")[0];
    }
    const hostDir = options.getHostDir();
    if (req.method === "GET" && pathname === "/updates.xml") {
      sendFile(res, path3.join(hostDir, "updates.xml"), "text/xml; charset=utf-8");
      return;
    }
    if (req.method === "GET" && pathname === "/extension.crx") {
      sendFile(res, path3.join(hostDir, "extension.crx"), "application/x-chrome-extension");
      return;
    }
    if (req.method === "GET" && pathname === "/status") {
      const manifest = readUpdateManifest(hostDir);
      const crxPath = path3.join(hostDir, "extension.crx");
      let crxOk = false;
      let crxSize = 0;
      try {
        const buf = fs2.readFileSync(crxPath);
        crxOk = buf.subarray(0, 4).toString("latin1") === "Cr24";
        crxSize = buf.length;
      } catch {
      }
      sendJson(res, 200, {
        ok: !!manifest && crxOk,
        appId: manifest?.appId || "",
        version: manifest?.version || "",
        codebase: manifest?.codebase || "",
        crx: crxOk,
        crxSize,
        port
      });
      return;
    }
    if (req.method === "GET" && pathname === "/bridge/poll") {
      const parsed = new URL(req.url || "/", `http://127.0.0.1:${port}`);
      const hold = Math.min(25e3, Math.max(1e3, parseInt(parsed.searchParams.get("hold") || "25000", 10) || 25e3));
      const cmd = await server_bridge(options).poll(parsed.searchParams.get("client") || "unknown", {
        browser: parsed.searchParams.get("browser") || "",
        url: parsed.searchParams.get("url") || "",
        title: parsed.searchParams.get("title") || "",
        managed: parsed.searchParams.get("managed") === "1"
      }, hold, (cancel) => {
        res.on("close", () => {
          if (!res.writableEnded) cancel();
        });
      });
      sendJson(res, 200, { ok: true, cmd });
      return;
    }
    if (req.method === "POST" && pathname === "/bridge/reply") {
      const body = await readBody(req);
      try {
        const payload = JSON.parse(body);
        const handled = server_bridge(options).reply(payload.client, payload);
        sendJson(res, 200, { ok: handled });
      } catch {
        sendJson(res, 400, { ok: false, error: "invalid json" });
      }
      return;
    }
    if (req.method === "GET" && pathname === "/bridge/status") {
      sendJson(res, 200, { ok: true, ...server_bridge(options).status() });
      return;
    }
    if (req.method === "POST" && pathname === "/pick") {
      const body = await readBody(req);
      try {
        const info = JSON.parse(body);
        options.onPick?.(info);
        sendJson(res, 200, { ok: true });
      } catch {
        sendJson(res, 400, { ok: false, error: "invalid json" });
      }
      return;
    }
    sendJson(res, 404, { ok: false, error: "not found", path: pathname });
  });
  server.on("listening", () => {
    listening = true;
    options.log?.(`\u63D2\u4EF6\u670D\u52A1\u5DF2\u542F\u52A8: ${PICK_BASE}`);
  });
  server.on("close", () => {
    listening = false;
  });
  server.on("error", (err) => {
    listening = false;
    options.log?.(`\u63D2\u4EF6\u670D\u52A1\u542F\u52A8\u5931\u8D25: ${err?.message || err}`);
  });
  return {
    server,
    port,
    isListening: () => listening,
    close: () => {
      try {
        server.close();
      } catch {
      }
    }
  };
}
function httpGetBuffer(url, timeoutMs = 3e3) {
  return new Promise((resolve6, reject) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve6({ status: res.statusCode || 0, body: Buffer.concat(chunks) }));
    });
    req.on("timeout", () => req.destroy(new Error("\u8BF7\u6C42\u8D85\u65F6")));
    req.on("error", reject);
  });
}
async function verifyExtensionServing(base = PICK_BASE, timeoutMs = 3e3) {
  const steps = [];
  let manifest = null;
  try {
    const res = await httpGetBuffer(`${base}/updates.xml?x=id%3Dunknown%26v%3D0%26uc`, timeoutMs);
    if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
    const xml = res.body.toString("utf-8");
    const appId = (xml.match(/appid="([a-p]+)"/) || [])[1] || "";
    steps.push({ name: "\u672C\u5730\u670D\u52A1\u5728\u7EBF\uFF08\u6D4F\u89C8\u5668\u540C\u6B3E\u67E5\u8BE2\u4E32\uFF09", ok: !!appId, detail: appId ? `\u6269\u5C55ID ${appId}` : "\u8FD4\u56DE\u5185\u5BB9\u4E0D\u662F\u5408\u6CD5\u6E05\u5355" });
    if (!appId) return { ok: false, steps, manifest: null };
    const update = xml.match(/<updatecheck([^>]*)\/?>/i);
    const attrs = update ? update[1] : "";
    const codebase = (attrs.match(/codebase="([^"]+)"/) || [])[1] || "";
    manifest = { appId, version: (attrs.match(/version="([^"]+)"/) || [])[1] || "", codebase };
  } catch (err) {
    steps.push({ name: "\u672C\u5730\u670D\u52A1\u5728\u7EBF\uFF08\u6D4F\u89C8\u5668\u540C\u6B3E\u67E5\u8BE2\u4E32\uFF09", ok: false, detail: err.message });
    return { ok: false, steps, manifest: null };
  }
  steps.push({ name: "\u66F4\u65B0\u6E05\u5355\u53EF\u89E3\u6790\uFF08ID/\u7248\u672C/codebase\uFF09", ok: !!manifest.version && !!manifest.codebase, detail: `${manifest.appId} v${manifest.version}` });
  try {
    const res = await httpGetBuffer(manifest.codebase, timeoutMs);
    const magic = res.body.subarray(0, 4).toString("latin1");
    steps.push({
      name: "\u63D2\u4EF6\u5305\u53EF\u4E0B\u8F7D\uFF08CRX3\uFF09",
      ok: res.status === 200 && magic === "Cr24",
      detail: res.status !== 200 ? `HTTP ${res.status}` : `Cr24 \u2713 ${Math.round(res.body.length / 1024)}KB`
    });
  } catch (err) {
    steps.push({ name: "\u63D2\u4EF6\u5305\u53EF\u4E0B\u8F7D\uFF08CRX3\uFF09", ok: false, detail: err.message });
  }
  try {
    const res = await httpGetBuffer(`${base}/updates.xml?x=id%3D${manifest.appId}%26v%3D${manifest.version}%26uc`, timeoutMs);
    steps.push({
      name: "\u6309\u6D4F\u89C8\u5668\u8BF7\u6C42\u4E32\u590D\u67E5\u6E05\u5355",
      ok: res.status === 200 && res.body.toString("utf-8").includes(manifest.appId),
      detail: `HTTP ${res.status}`
    });
  } catch (err) {
    steps.push({ name: "\u6309\u6D4F\u89C8\u5668\u8BF7\u6C42\u4E32\u590D\u67E5\u6E05\u5355", ok: false, detail: err.message });
  }
  return { ok: steps.every((s) => s.ok), steps, manifest };
}

// electron/extension-state.ts
var fs3 = __toESM(require("fs"));
var path4 = __toESM(require("path"));
var EMPTY_STATE = {
  installed: false,
  enabled: null,
  version: "",
  disableReasons: [],
  bestProfile: "",
  profiles: [],
  removedAfterInstall: false
};
var DISABLE_SUSPICIOUS_INSTALL = 256;
function isOffStoreBlocked(disableReasons) {
  return disableReasons.includes(DISABLE_SUSPICIOUS_INSTALL);
}
var DISABLE_REASON_LABEL = {
  1: "\u88AB\u624B\u52A8\u505C\u7528\uFF08\u5728\u6269\u5C55\u9875\u70B9\u5F00\u5173\u5373\u53EF\uFF09",
  2: "\u6743\u9650\u53D8\u66F4\u5F85\u786E\u8BA4\uFF08\u6269\u5C55\u9875\u70B9\u4E00\u4E0B\uFF09",
  16: "\u88AB\u6D4F\u89C8\u5668\u5B89\u5168\u6E05\u7406",
  64: "\u7B7E\u540D\u672A\u9A8C\u8BC1",
  128: "\u8FDC\u7A0B\u5B89\u88C5\u5F85\u6E05\u7406",
  256: "\u6D4F\u89C8\u5668\u7981\u6B62\u542F\u7528\u975E\u5546\u5E97\u63D2\u4EF6\uFF08\u5F00\u5173\u662F\u7F6E\u7070\u7684\uFF0C\u53EA\u80FD\u4FDD\u7559\u6216\u79FB\u9664\uFF09",
  512: "\u63D2\u4EF6\u7248\u672C\u8FC7\u65E7\uFF0C\u91CD\u542F\u6D4F\u89C8\u5668\u81EA\u52A8\u66F4\u65B0",
  2048: "\u88AB\u4F01\u4E1A\u7B56\u7565\u963B\u6B62",
  4096: "\u6587\u4EF6\u635F\u574F\uFF0C\u9700\u91CD\u88C5"
};
function describeDisableReasons(reasons) {
  if (!reasons.length) return "";
  return reasons.map((r) => DISABLE_REASON_LABEL[r] || `\u505C\u7528\u539F\u56E0#${r}`).join("\uFF1B");
}
function browserUserDataRoot(browser, home) {
  return browser === "edge" ? path4.join(home, "AppData", "Local", "Microsoft", "Edge", "User Data") : path4.join(home, "AppData", "Local", "Google", "Chrome", "User Data");
}
function listProfiles(userDataRoot) {
  try {
    return fs3.readdirSync(userDataRoot).filter((n) => n === "Default" || /^Profile \d+$/.test(n)).filter((n) => {
      try {
        return fs3.statSync(path4.join(userDataRoot, n)).isDirectory();
      } catch {
        return false;
      }
    });
  } catch {
    return [];
  }
}
function readJsonSafe(fp) {
  try {
    return JSON.parse(fs3.readFileSync(fp, "utf-8"));
  } catch {
    return null;
  }
}
function readProfileState(userDataRoot, profile, appId) {
  const profDir = path4.join(userDataRoot, profile);
  try {
    if (!fs3.statSync(profDir).isDirectory()) return null;
  } catch {
    return null;
  }
  const base = { profile, installed: false, enabled: null, version: "", disableReasons: [], removedAfterInstall: false };
  for (const file of ["Secure Preferences", "Preferences"]) {
    const j = readJsonSafe(path4.join(profDir, file));
    if (!j) continue;
    const entry = j?.extensions?.settings?.[appId];
    if (entry) {
      const reasons = Array.isArray(entry.disable_reasons) ? entry.disable_reasons : [];
      let version = "";
      try {
        const lastSeg = String(entry.path || "").split(/[\\/]/).filter(Boolean).pop() || "";
        const candidates = [
          path4.join(profDir, "Extensions", appId, lastSeg, "manifest.json"),
          path4.join(profDir, "Extensions", appId, String(entry.path || ""), "manifest.json")
        ];
        const extRoot = path4.join(profDir, "Extensions", appId);
        try {
          const vdirs = fs3.readdirSync(extRoot).filter((x) => fs3.existsSync(path4.join(extRoot, x, "manifest.json")));
          if (vdirs.length) candidates.push(path4.join(extRoot, vdirs[0], "manifest.json"));
        } catch {
        }
        for (const c of candidates) {
          try {
            const mf = JSON.parse(fs3.readFileSync(c, "utf-8"));
            if (mf && mf.version) {
              version = String(mf.version);
              break;
            }
          } catch {
          }
        }
      } catch {
      }
      return { ...base, installed: true, enabled: reasons.length === 0, version, disableReasons: reasons };
    }
    if (j?.updateclientdata?.apps?.[appId]) return { ...base, removedAfterInstall: true };
  }
  try {
    const dir = path4.join(profDir, "Extensions", appId);
    const v = fs3.existsSync(dir) ? fs3.readdirSync(dir).find((x) => fs3.existsSync(path4.join(dir, x, "manifest.json"))) : void 0;
    if (v) return { ...base, installed: true, enabled: null, version: v.replace(/_\d+$/, "") };
  } catch {
  }
  return base;
}
function readDefaultProfileState(browser, appId, home) {
  const userDataRoot = browserUserDataRoot(browser, home);
  const profiles = listProfiles(userDataRoot).map((p) => readProfileState(userDataRoot, p, appId)).filter(Boolean);
  if (!profiles.length) return EMPTY_STATE;
  const installedOnes = profiles.filter((p) => p.installed);
  const rank = (p) => p.enabled === true ? 0 : p.enabled === false ? 1 : 2;
  const best = [...installedOnes].sort((a, b) => rank(a) - rank(b))[0];
  return {
    installed: installedOnes.length > 0,
    enabled: best ? best.enabled : null,
    version: best?.version || "",
    disableReasons: best?.disableReasons || [],
    bestProfile: best?.profile || "",
    profiles,
    removedAfterInstall: profiles.some((p) => p.removedAfterInstall)
  };
}
function isUninstallBlocked(browser, appId, home) {
  const userDataRoot = browserUserDataRoot(browser, home);
  const blockedIn = [];
  for (const profile of listProfiles(userDataRoot)) {
    const j = readJsonSafe(path4.join(userDataRoot, profile, "Preferences"));
    const list = j?.extensions?.external_uninstalls;
    if (Array.isArray(list) && list.includes(appId)) blockedIn.push(profile);
  }
  return { blocked: blockedIn.length > 0, profiles: blockedIn };
}
function clearExternalUninstallBlock(browser, appId, home) {
  const userDataRoot = browserUserDataRoot(browser, home);
  let cleaned = 0;
  for (const profile of listProfiles(userDataRoot)) {
    const fp = path4.join(userDataRoot, profile, "Preferences");
    try {
      const raw = fs3.readFileSync(fp, "utf-8");
      const j = JSON.parse(raw);
      const list = j?.extensions?.external_uninstalls;
      if (!Array.isArray(list) || !list.includes(appId)) continue;
      j.extensions.external_uninstalls = list.filter((x) => x !== appId);
      fs3.writeFileSync(fp, JSON.stringify(j), "utf-8");
      cleaned++;
    } catch {
    }
  }
  return cleaned;
}

// electron/fs-list-filter.ts
function buildNameMatcher(filter) {
  const text = String(filter ?? "").trim();
  if (!text) return () => true;
  const matchers = text.split(/[,，|]/).map((p) => p.trim()).filter(Boolean).map((p) => {
    if (p.includes("*") || p.includes("?")) {
      const re = new RegExp(
        "^" + p.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$",
        "i"
      );
      return (name) => re.test(name);
    }
    const suffix = (p.startsWith(".") || !p.includes(".") ? "." + p.replace(/^\./, "") : p).toLowerCase();
    return (name) => name.toLowerCase().endsWith(suffix);
  });
  if (!matchers.length) return () => true;
  return (name) => matchers.some((m) => m(name));
}

// electron/robot-runner.ts
var import_electron3 = require("electron");
var fs4 = __toESM(require("fs"));
var path5 = __toESM(require("path"));
var ROBOT_FILE_NAME = "robot.json";
var ROBOT_LOG_NAME = "robot.log";
var ROBOT_FORMAT = "free-rpa-robot";
var _originalFs = null;
function originalFs() {
  if (!_originalFs) {
    try {
      _originalFs = require("original-fs");
    } catch {
      _originalFs = fs4;
    }
  }
  return _originalFs;
}
function shouldSkip(name) {
  if (/^Uninstall .*\.exe$/i.test(name)) return true;
  if (/\.bak($|[-_.])/i.test(name)) return true;
  if (/\.log$/i.test(name)) return true;
  if (name === ".selftest-bundle.cjs" || name === ".selftest-bundle.mjs") return true;
  return false;
}
function walkFiles(dir, skipDir, out, depth = 0) {
  if (depth > 12) return;
  let entries;
  try {
    entries = fs4.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path5.join(dir, entry.name);
    if (skipDir && path5.resolve(full) === path5.resolve(skipDir)) continue;
    if (/\.asar$/i.test(entry.name)) {
      if (entry.isFile()) out.push(full);
      continue;
    }
    if (entry.isDirectory()) walkFiles(full, skipDir, out, depth + 1);
    else if (entry.isFile() && !shouldSkip(entry.name)) out.push(full);
  }
}
function planPortableCopy(srcDir, targetDir, exeName = "Free-RPA.exe") {
  const files = [];
  walkFiles(srcDir, targetDir, files);
  const plan = [];
  for (const from of files) {
    const rel = path5.relative(srcDir, from);
    const renamed = path5.basename(rel) === exeName ? `${path5.basename(targetDir)}.exe` : rel;
    plan.push({ from, to: path5.join(targetDir, renamed), rel: renamed });
  }
  return plan;
}
function executePortableCopy(plan) {
  const raw = originalFs();
  let bytes = 0;
  let hardlinked = 0;
  for (const entry of plan) {
    raw.mkdirSync(path5.dirname(entry.to), { recursive: true });
    try {
      raw.linkSync(entry.from, entry.to);
      hardlinked++;
    } catch {
      raw.copyFileSync(entry.from, entry.to);
    }
    try {
      bytes += fs4.statSync(entry.from).size;
    } catch {
    }
  }
  return { files: plan.length, bytes, hardlinked };
}
function safeRobotName(raw) {
  const cleaned = String(raw ?? "").replace(/[\\/:*?"<>|]/g, "_").replace(/[\r\n\t]/g, " ").trim();
  return cleaned.replace(/[. ]+$/, "").slice(0, 60) || "\u6211\u7684\u673A\u5668\u4EBA";
}
function normalizeRobotBundle(raw) {
  let json;
  try {
    json = JSON.parse(raw);
  } catch (err) {
    throw new Error(`\u673A\u5668\u4EBA\u6587\u4EF6\u4E0D\u662F\u5408\u6CD5\u7684 JSON\uFF1A${err.message}`);
  }
  if (json && json.format === ROBOT_FORMAT && json.workflow) {
    return { name: String(json.name || "\u6211\u7684\u673A\u5668\u4EBA"), workflow: json.workflow };
  }
  if (!json || !Array.isArray(json.nodes)) {
    throw new Error("\u6587\u4EF6\u91CC\u6CA1\u6709\u6D41\u7A0B\u8282\u70B9\uFF08\u65E2\u4E0D\u662F\u5BFC\u51FA\u7684\u673A\u5668\u4EBA\u6587\u4EF6\uFF0C\u4E5F\u4E0D\u662F\u6D41\u7A0B\u6587\u4EF6\uFF09");
  }
  return { name: String(json.name || "\u6211\u7684\u673A\u5668\u4EBA"), workflow: json };
}
function resolveRobotFile(argv, exeDir, fileExists) {
  const idx = argv.findIndex((a) => a === "--run-robot" || a === "--robot");
  if (idx >= 0 && argv[idx + 1]) {
    return { file: path5.resolve(argv[idx + 1]), autoClose: true };
  }
  const beside = path5.join(exeDir, ROBOT_FILE_NAME);
  if (fileExists(beside)) return { file: beside, autoClose: false };
  return null;
}
function buildPortableRobot(opts) {
  const name = safeRobotName(opts.name);
  const outDir = path5.join(opts.parentDir, name);
  if (fs4.existsSync(outDir)) {
    return { ok: false, error: `\u76EE\u6807\u5DF2\u5B58\u5728\uFF1A${outDir}
\u6362\u4E2A\u540D\u5B57\uFF0C\u6216\u5148\u628A\u90A3\u4E2A\u6587\u4EF6\u5939\u5220\u6389\u3002` };
  }
  if (!fs4.existsSync(path5.join(opts.srcDir, "resources", "app.asar"))) {
    return { ok: false, error: "\u5F53\u524D\u4E0D\u662F\u6253\u5305\u7248\u7A0B\u5E8F\uFF0C\u5BFC\u51FA\u4E0D\u4E86\u4FBF\u643A\u8FD0\u884C\u5668\uFF08\u8BF7\u5728\u5B89\u88C5\u597D\u7684 Free-RPA.exe \u91CC\u7528\u8FD9\u4E2A\u529F\u80FD\uFF09" };
  }
  const exeName = opts.exeName || path5.basename(import_electron3.app.getPath("exe"));
  const plan = planPortableCopy(opts.srcDir, outDir, exeName);
  if (!plan.length) return { ok: false, error: `\u6CA1\u627E\u5230\u8981\u590D\u5236\u7684\u7A0B\u5E8F\u6587\u4EF6\uFF1A${opts.srcDir}` };
  const stats = executePortableCopy(plan);
  const bundle = {
    format: ROBOT_FORMAT,
    version: 1,
    name,
    exportedAt: (/* @__PURE__ */ new Date()).toISOString(),
    workflow: opts.workflow
  };
  fs4.writeFileSync(path5.join(outDir, ROBOT_FILE_NAME), JSON.stringify(bundle, null, 2), "utf-8");
  const exePath = path5.join(outDir, `${name}.exe`);
  if (!fs4.existsSync(exePath)) {
    return { ok: false, error: `\u5BFC\u51FA\u540E\u6CA1\u627E\u5230\u8FD0\u884C\u7A0B\u5E8F\uFF1A${exePath}`, outDir };
  }
  return { ok: true, outDir, exePath, files: stats.files + 1, bytes: stats.bytes, hardlinked: stats.hardlinked };
}
var RobotSession = class {
  file;
  name;
  autoClose;
  workflowJson;
  win = null;
  finished = false;
  logLines = [];
  constructor(file, opts) {
    const raw = fs4.readFileSync(file, "utf-8");
    const parsed = normalizeRobotBundle(raw);
    this.file = file;
    this.name = parsed.name;
    this.workflowJson = JSON.stringify(parsed.workflow, null, 2);
    this.autoClose = opts.autoClose;
  }
  get logPath() {
    return path5.join(path5.dirname(this.file), ROBOT_LOG_NAME);
  }
  get window() {
    return this.win;
  }
  payload() {
    return { kind: "robot", title: this.name, workflowJson: this.workflowJson, autoClose: this.autoClose, appVersion: import_electron3.app.getVersion() };
  }
  /** 启动登记：robot.log 第一行就写清「哪个版本、跑的是哪个机器人」 */
  startLog() {
    this.appendLog(`[info] Free-RPA v${import_electron3.app.getVersion()} \u673A\u5668\u4EBA\u300C${this.name}\u300D\u5F00\u59CB\u8FD0\u884C`);
  }
  appendLog(line) {
    this.logLines.push(line);
    if (this.logLines.length > 4e3) this.logLines = this.logLines.slice(-2e3);
    try {
      fs4.appendFileSync(this.logPath, `${(/* @__PURE__ */ new Date()).toISOString()} ${line}
`, "utf-8");
    } catch {
    }
  }
  async open() {
    this.win = new import_electron3.BrowserWindow({
      width: 960,
      height: 680,
      title: `Free-RPA \u673A\u5668\u4EBA - ${this.name}`,
      backgroundColor: "#1e1e1e",
      icon: path5.join(__dirname, "../public/icon.ico"),
      webPreferences: {
        preload: path5.join(__dirname, "preload.js"),
        contextIsolation: true,
        nodeIntegration: false
      }
    });
    this.win.on("closed", () => {
      this.win = null;
      if (!this.finished) import_electron3.app.exit(2);
    });
    if (process.env.NODE_ENV === "development" || process.env.VITE_DEV_SERVER_URL) {
      const base = process.env.VITE_DEV_SERVER_URL || "http://localhost:5173";
      await this.win.loadURL(`${base}?autorun=1&robot=1`);
    } else {
      await this.win.loadFile(path5.join(__dirname, "../dist/index.html"), { query: { autorun: "1", robot: "1" } });
    }
  }
  /** 运行结束：写日志、置退出码；命令行模式直接退出，双击模式留着窗口给用户看结果 */
  finish(success, message) {
    if (this.finished) return;
    this.finished = true;
    this.appendLog(`${success ? "[\u6210\u529F]" : "[\u5931\u8D25]"} ${message}`);
    if (this.autoClose) {
      setTimeout(() => import_electron3.app.exit(success ? 0 : 1), 200);
    } else if (this.win && !this.win.isDestroyed()) {
      this.win.setTitle(`Free-RPA \u673A\u5668\u4EBA - ${this.name}\uFF08${success ? "\u8FD0\u884C\u6210\u529F" : "\u8FD0\u884C\u5931\u8D25"}\uFF09`);
    }
  }
};

// electron/mail-manager.ts
function splitPaths(raw) {
  return String(raw || "").split(/[;\n]/).map((s) => s.trim()).filter(Boolean);
}
function loadDriver(name) {
  try {
    return require(name);
  } catch (err) {
    throw new Error(`\u90AE\u4EF6\u9A71\u52A8 ${name} \u672A\u5B89\u88C5\uFF1A${err.message}`);
  }
}
async function sendMail(opts) {
  const { host, user, password, to } = opts;
  if (!host || !user || !password) throw new Error("SMTP \u53C2\u6570\u4E0D\u5B8C\u6574\uFF1A\u9700\u8981 \u670D\u52A1\u5668\u5730\u5740 / \u8D26\u53F7 / \u5BC6\u7801\u6216\u6388\u6743\u7801");
  if (!to) throw new Error("\u7F3A\u5C11\u6536\u4EF6\u4EBA\uFF08to\uFF09");
  const port = Number(opts.port) || (opts.secure === false ? 587 : 465);
  const secure = opts.secure === void 0 ? port === 465 : !!opts.secure;
  const nodemailer = loadDriver("nodemailer");
  const transporter = nodemailer.createTransport({
    host,
    port,
    secure,
    auth: { user, pass: password },
    connectionTimeout: (Number(opts.timeoutSec) || 30) * 1e3
  });
  try {
    const info = await transporter.sendMail({
      from: opts.from || user,
      to,
      cc: opts.cc || void 0,
      bcc: opts.bcc || void 0,
      subject: opts.subject || "",
      text: opts.text || void 0,
      html: opts.html || void 0,
      attachments: splitPaths(opts.attachments).map((p) => ({ path: p }))
    });
    return {
      messageId: info?.messageId,
      accepted: (info?.accepted || []).map((a) => typeof a === "string" ? a : a?.address).filter(Boolean),
      rejected: (info?.rejected || []).map((a) => typeof a === "string" ? a : a?.address).filter(Boolean)
    };
  } finally {
    transporter.close?.();
  }
}
function addrList(list) {
  return (Array.isArray(list) ? list : []).map((a) => typeof a === "string" ? a : a?.address || a?.name || "").filter(Boolean).join(", ");
}
async function withImap(account, folder, fn) {
  const { ImapFlow } = loadDriver("imapflow");
  const port = Number(account.port) || (account.secure === false ? 143 : 993);
  const secure = account.secure === void 0 ? port === 993 : !!account.secure;
  const client = new ImapFlow({
    host: account.host,
    port,
    secure,
    auth: { user: account.user, pass: account.password },
    logger: false,
    emitLogs: false
  });
  await client.connect();
  try {
    return await fn(client, folder || "INBOX");
  } finally {
    try {
      await client.logout();
    } catch {
      try {
        client.close();
      } catch {
      }
    }
  }
}
async function receiveMail(opts) {
  if (!opts.host || !opts.user || !opts.password) throw new Error("IMAP \u53C2\u6570\u4E0D\u5B8C\u6574\uFF1A\u9700\u8981 \u670D\u52A1\u5668\u5730\u5740 / \u8D26\u53F7 / \u5BC6\u7801\u6216\u6388\u6743\u7801");
  const limit = Math.min(50, Math.max(1, Math.floor(Number(opts.limit) || 10)));
  return withImap(opts, opts.folder || "INBOX", async (client, mailbox) => {
    const lock = await client.getMailboxLock(mailbox);
    const messages = [];
    try {
      const criteria = {};
      if (opts.unreadOnly) criteria.seen = false;
      if (opts.sinceDays && Number(opts.sinceDays) > 0) {
        criteria.since = new Date(Date.now() - Number(opts.sinceDays) * 864e5);
      }
      if (opts.subjectContains) criteria.subject = opts.subjectContains;
      if (opts.fromContains) criteria.from = opts.fromContains;
      let uids = await client.search(criteria, { uid: true }) || [];
      uids = uids.slice(-limit).reverse();
      for (const uid of uids) {
        const msg = await client.fetchOne(String(uid), { envelope: true, bodyStructure: true, flags: true, uid: true }, { uid: true });
        if (!msg) continue;
        const attachments = [];
        const walk = (node) => {
          if (!node) return;
          if (node.disposition === "attachment" || node.dispositionParameters && node.dispositionParameters.filename) {
            attachments.push({
              name: node.dispositionParameters?.filename || node.parameters?.name || `attachment_${node.part}`,
              size: Number(node.size) || 0
            });
          }
          (node.childNodes || []).forEach(walk);
        };
        walk(msg.bodyStructure);
        messages.push({
          uid: Number(msg.uid || uid),
          subject: msg.envelope?.subject || "(\u65E0\u4E3B\u9898)",
          from: addrList(msg.envelope?.from),
          to: addrList(msg.envelope?.to),
          date: msg.envelope?.date ? new Date(msg.envelope.date).toISOString() : "",
          seen: !!(msg.flags && msg.flags.has && msg.flags.has("\\Seen")),
          attachments
        });
      }
      return { messages, count: messages.length };
    } finally {
      lock.release();
    }
  });
}
async function downloadAttachments(opts) {
  if (!opts.saveDir) throw new Error("\u7F3A\u5C11\u9644\u4EF6\u4FDD\u5B58\u76EE\u5F55");
  const fs8 = await import("node:fs");
  const path9 = await import("node:path");
  await fs8.promises.mkdir(opts.saveDir, { recursive: true });
  return withImap(opts, opts.folder || "INBOX", async (client, mailbox) => {
    const lock = await client.getMailboxLock(mailbox);
    const files = [];
    try {
      let targetUid = Number(opts.uid) || 0;
      if (!targetUid) {
        const criteria = {};
        if (opts.subjectContains) criteria.subject = opts.subjectContains;
        const uids = await client.search(criteria, { uid: true }) || [];
        if (!uids.length) throw new Error(`\u6CA1\u627E\u5230\u5339\u914D\u7684\u90AE\u4EF6\uFF08\u4E3B\u9898\u5305\u542B\u300C${opts.subjectContains || "\u4EFB\u610F"}\u300D\uFF09`);
        targetUid = uids[uids.length - 1];
      }
      const msg = await client.fetchOne(String(targetUid), { bodyStructure: true }, { uid: true });
      if (!msg?.bodyStructure) throw new Error(`\u90AE\u4EF6 ${targetUid} \u4E0D\u5B58\u5728\u6216\u5DF2\u5220\u9664`);
      const parts = [];
      const walk = (node) => {
        if (!node) return;
        if (node.disposition === "attachment" || node.dispositionParameters && node.dispositionParameters.filename) parts.push(node);
        (node.childNodes || []).forEach(walk);
      };
      walk(msg.bodyStructure);
      if (!parts.length) return { files: [], count: 0 };
      const used = /* @__PURE__ */ new Set();
      for (const part of parts) {
        const name = part.dispositionParameters?.filename || part.parameters?.name || `attachment_${part.part}`;
        let finalName = name;
        let n = 2;
        while (used.has(finalName.toLowerCase())) {
          const ext = path9.extname(name);
          finalName = `${path9.basename(name, ext)}_${n++}${ext}`;
        }
        used.add(finalName.toLowerCase());
        const dl = await client.download(String(targetUid), part.part, { uid: true });
        if (!dl?.content) continue;
        const chunks = [];
        for await (const chunk of dl.content) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        const out = path9.join(opts.saveDir, finalName);
        await fs8.promises.writeFile(out, Buffer.concat(chunks));
        files.push(out);
      }
      return { files, count: files.length };
    } finally {
      lock.release();
    }
  });
}
function registerMailIPC(ipcMain4) {
  ipcMain4.handle("mail:send", async (_e, opts) => sendMail(opts));
  ipcMain4.handle("mail:receive", async (_e, opts) => receiveMail(opts));
  ipcMain4.handle("mail:attachments", async (_e, opts) => downloadAttachments(opts));
}

// electron/office-manager.ts
var fs5 = __toESM(require("node:fs"));
var path6 = __toESM(require("node:path"));
var import_node_child_process = require("node:child_process");
function loadDriver2(name) {
  try {
    return require(name);
  } catch (err) {
    throw new Error(`\u6587\u6863\u9A71\u52A8 ${name} \u672A\u5B89\u88C5\uFF1A${err.message}`);
  }
}
function splitPaths2(raw) {
  return String(raw || "").split(/[;\n]/).map((s) => s.trim()).filter(Boolean);
}
function stripPageMarkers(text) {
  return String(text || "").split(/\r?\n/).filter((line) => !/^\s*--\s*\d+\s+of\s+\d+\s*--\s*$/.test(line)).join("\n").trim();
}
async function pdfExtractText(filePath) {
  if (!filePath) throw new Error("\u7F3A\u5C11 PDF \u6587\u4EF6\u8DEF\u5F84");
  const { PDFParse } = loadDriver2("pdf-parse");
  const data = new Uint8Array(await fs5.promises.readFile(filePath));
  const parser = new PDFParse({ data });
  try {
    const result = await parser.getText();
    return { text: stripPageMarkers(result?.text || ""), pages: Number(result?.total) || 0 };
  } finally {
    await parser.destroy?.().catch?.(() => {
    });
  }
}
async function pdfMerge(paths, outPath) {
  const list = splitPaths2(Array.isArray(paths) ? paths.join("\n") : paths);
  if (list.length < 2) throw new Error("\u5408\u5E76\u81F3\u5C11\u9700\u8981 2 \u4E2A PDF \u6587\u4EF6");
  if (!outPath) throw new Error("\u7F3A\u5C11\u8F93\u51FA\u8DEF\u5F84");
  const { PDFDocument } = loadDriver2("pdf-lib");
  const out = await PDFDocument.create();
  for (const p of list) {
    const src = await PDFDocument.load(await fs5.promises.readFile(p), { ignoreEncryption: true });
    const pages = await out.copyPages(src, src.getPageIndices());
    pages.forEach((pg) => out.addPage(pg));
  }
  await fs5.promises.mkdir(path6.dirname(outPath), { recursive: true });
  await fs5.promises.writeFile(outPath, Buffer.from(await out.save()));
  return { success: true, pages: out.getPageCount(), path: outPath };
}
async function pdfSplit(filePath, outDir, mode = "each", range) {
  if (!filePath) throw new Error("\u7F3A\u5C11 PDF \u6587\u4EF6\u8DEF\u5F84");
  const { PDFDocument } = loadDriver2("pdf-lib");
  const src = await PDFDocument.load(await fs5.promises.readFile(filePath), { ignoreEncryption: true });
  const total = src.getPageCount();
  const base = path6.basename(filePath, path6.extname(filePath));
  const dir = outDir || path6.dirname(filePath);
  await fs5.promises.mkdir(dir, { recursive: true });
  const files = [];
  if (mode === "range") {
    const m = /^(\d+)\s*-\s*(\d+)$/.exec(String(range || "").trim());
    if (!m) throw new Error(`\u9875\u7801\u8303\u56F4\u683C\u5F0F\u5E94\u4E3A\u300C2-4\u300D\uFF08\u5F53\u524D PDF \u5171 ${total} \u9875\uFF09`);
    const start = Math.max(1, parseInt(m[1], 10));
    const end = Math.min(total, parseInt(m[2], 10));
    if (start > end) throw new Error(`\u9875\u7801\u8303\u56F4\u65E0\u6548\uFF1A${start}-${end}`);
    const out = await PDFDocument.create();
    const indices = [];
    for (let i = start - 1; i < end; i++) indices.push(i);
    const pages = await out.copyPages(src, indices);
    pages.forEach((pg) => out.addPage(pg));
    const outPath = path6.join(dir, `${base}_p${start}-${end}.pdf`);
    await fs5.promises.writeFile(outPath, Buffer.from(await out.save()));
    files.push(outPath);
  } else {
    for (let i = 0; i < total; i++) {
      const out = await PDFDocument.create();
      const pages = await out.copyPages(src, [i]);
      pages.forEach((pg) => out.addPage(pg));
      const outPath = path6.join(dir, `${base}_\u7B2C${i + 1}\u9875.pdf`);
      await fs5.promises.writeFile(outPath, Buffer.from(await out.save()));
      files.push(outPath);
    }
  }
  return { success: true, files };
}
async function wordExtractText(filePath, format = "text") {
  if (!filePath) throw new Error("\u7F3A\u5C11 Word \u6587\u4EF6\u8DEF\u5F84");
  if (!/\.docx$/i.test(filePath)) throw new Error("\u53EA\u652F\u6301 .docx\uFF08\u65E7\u7248 .doc \u8BF7\u5148\u7528 Word \u53E6\u5B58\u4E3A .docx\uFF09");
  const mammoth = loadDriver2("mammoth");
  const buffer = await fs5.promises.readFile(filePath);
  if (format === "html") {
    const r2 = await mammoth.convertToHtml({ buffer });
    return { content: String(r2?.value || "") };
  }
  const r = await mammoth.extractRawText({ buffer });
  return { content: String(r?.value || "") };
}
async function wordCreate(filePath, content, title) {
  if (!filePath) throw new Error("\u7F3A\u5C11\u8F93\u51FA\u8DEF\u5F84");
  if (!/\.docx$/i.test(filePath)) throw new Error("\u8F93\u51FA\u6587\u4EF6\u9700\u8981\u662F .docx");
  const { Document, Packer, Paragraph, TextRun, HeadingLevel } = loadDriver2("docx");
  const children = [];
  if (title) children.push(new Paragraph({ text: title, heading: HeadingLevel.TITLE }));
  for (const rawLine of String(content || "").split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (!line.trim()) continue;
    if (line.startsWith("## ")) children.push(new Paragraph({ text: line.slice(3), heading: HeadingLevel.HEADING_2 }));
    else if (line.startsWith("# ")) children.push(new Paragraph({ text: line.slice(2), heading: HeadingLevel.HEADING_1 }));
    else if (line.startsWith("- ")) children.push(new Paragraph({ text: line.slice(2), bullet: { level: 0 } }));
    else children.push(new Paragraph({ children: [new TextRun(line)] }));
  }
  const doc = new Document({ sections: [{ children: children.length ? children : [new Paragraph("")] }] });
  await fs5.promises.mkdir(path6.dirname(filePath), { recursive: true });
  await fs5.promises.writeFile(filePath, Buffer.from(await Packer.toBuffer(doc)));
  return { success: true, path: filePath };
}
function buildWordToPdfScript(src, out) {
  const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
  return [
    '$ErrorActionPreference = "Stop"',
    "$word = New-Object -ComObject Word.Application",
    "$word.Visible = $false",
    "try {",
    `  $doc = $word.Documents.Open(${q(src)}, $false, $true)`,
    `  $doc.SaveAs2(${q(out)}, 17)`,
    "  $doc.Close($false)",
    "} finally {",
    "  $word.Quit()",
    "}",
    'Write-Output "OK"'
  ].join("\r\n");
}
async function wordToPdf(filePath, outPath) {
  if (!filePath) throw new Error("\u7F3A\u5C11 Word \u6587\u4EF6\u8DEF\u5F84");
  if (!/\.docx?$/i.test(filePath)) throw new Error("\u53EA\u652F\u6301 .doc / .docx");
  const src = path6.resolve(filePath);
  const out = path6.resolve(outPath || path6.join(path6.dirname(src), `${path6.basename(src, path6.extname(src))}.pdf`));
  await fs5.promises.mkdir(path6.dirname(out), { recursive: true });
  const script = buildWordToPdfScript(src, out);
  await new Promise((resolve6, reject) => {
    const timer = setTimeout(() => reject(new Error("Word \u8F6C PDF \u8D85\u65F6\uFF0860s\uFF09\uFF1A\u6587\u6863\u53EF\u80FD\u592A\u5927\u6216 Word \u5F39\u4E86\u5BF9\u8BDD\u6846")), 6e4);
    (0, import_node_child_process.execFile)("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], (err) => {
      clearTimeout(timer);
      if (err) {
        const msg = /无法|800A01AD|ActiveX|COM/i.test(String(err.message)) ? `Word \u8F6C PDF \u5931\u8D25\uFF1A\u9700\u8981\u672C\u673A\u5B89\u88C5 Microsoft Word\uFF08${err.message.split("\n")[0]}\uFF09` : `Word \u8F6C PDF \u5931\u8D25\uFF1A${err.message.split("\n")[0]}`;
        reject(new Error(msg));
      } else resolve6();
    });
  });
  if (!fs5.existsSync(out)) throw new Error("Word \u8F6C PDF \u7ED3\u675F\u4F46\u6CA1\u627E\u5230\u8F93\u51FA\u6587\u4EF6\uFF08\u53EF\u80FD\u88AB Word \u62D2\u7EDD\u8F6C\u6362\uFF09");
  return { success: true, path: out };
}
function registerOfficeIPC(ipcMain4) {
  ipcMain4.handle("pdf:extract-text", async (_e, filePath) => pdfExtractText(filePath));
  ipcMain4.handle("pdf:merge", async (_e, paths, outPath) => pdfMerge(paths, outPath));
  ipcMain4.handle("pdf:split", async (_e, filePath, outDir, mode, range) => pdfSplit(filePath, outDir, mode, range));
  ipcMain4.handle("word:extract-text", async (_e, filePath, format) => wordExtractText(filePath, format));
  ipcMain4.handle("word:create", async (_e, filePath, content, title) => wordCreate(filePath, content, title));
  ipcMain4.handle("word:to-pdf", async (_e, filePath, outPath) => wordToPdf(filePath, outPath));
}

// electron/db-manager.ts
var fs6 = __toESM(require("node:fs"));
var path7 = __toESM(require("node:path"));
var connections = /* @__PURE__ */ new Map();
var nextHandle = 1;
function loadDriver3(name) {
  try {
    return require(name);
  } catch (err) {
    throw new Error(`\u6570\u636E\u5E93\u9A71\u52A8 ${name} \u672A\u5B89\u88C5\uFF1A${err.message}`);
  }
}
function resolveSqlJsWasm() {
  const fileName = "sql-wasm.wasm";
  try {
    const main = require.resolve("sql.js");
    return path7.join(path7.dirname(main), fileName);
  } catch {
  }
  const candidates = [
    path7.join(__dirname, "..", "node_modules", "sql.js", "dist", fileName),
    path7.join(process.resourcesPath || "", "app.asar", "node_modules", "sql.js", "dist", fileName),
    path7.join(process.resourcesPath || "", "app.asar.unpacked", "node_modules", "sql.js", "dist", fileName)
  ];
  for (const c of candidates) {
    try {
      if (fs6.existsSync(c)) return c;
    } catch {
    }
  }
  throw new Error("\u627E\u4E0D\u5230 sql-wasm.wasm\uFF1ASQLite \u9A71\u52A8\u5B89\u88C5\u4E0D\u5B8C\u6574");
}
function translatePlaceholders(type, sqlText) {
  if (type === "postgres") {
    let i = 0;
    return { text: String(sqlText).replace(/\?/g, () => `$${++i}`), style: "dollar" };
  }
  if (type === "mssql") {
    let i = 0;
    return { text: String(sqlText).replace(/\?/g, () => `@p${++i}`), style: "named" };
  }
  return { text: String(sqlText), style: "q" };
}
function isQuerySql(sqlText) {
  return /^\s*(select|with|show|pragma)\b/i.test(String(sqlText || ""));
}
async function dbConnect(cfg) {
  const type = cfg?.type;
  if (!["mysql", "postgres", "mssql", "sqlite"].includes(type)) {
    throw new Error(`\u4E0D\u652F\u6301\u7684\u6570\u636E\u5E93\u7C7B\u578B\uFF1A${type}\uFF08\u53EF\u9009 mysql / postgres / mssql / sqlite\uFF09`);
  }
  const timeoutMs = Math.max(1, Number(cfg.timeoutSec) || 15) * 1e3;
  let entry;
  if (type === "sqlite") {
    if (!cfg.filePath) throw new Error("SQLite \u9700\u8981\u586B\u5199\u6570\u636E\u5E93\u6587\u4EF6\u8DEF\u5F84");
    const initSqlJs = loadDriver3("sql.js");
    const SQL = await initSqlJs({ locateFile: () => resolveSqlJsWasm() });
    const file = path7.resolve(cfg.filePath);
    const bytes = fs6.existsSync(file) ? fs6.readFileSync(file) : null;
    entry = { type, client: bytes ? new SQL.Database(bytes) : new SQL.Database(), file, dirty: !bytes };
    if (!bytes) {
      fs6.mkdirSync(path7.dirname(file), { recursive: true });
      fs6.writeFileSync(file, Buffer.from(entry.client.export()));
      entry.dirty = false;
    }
  } else if (type === "mysql") {
    const mysql = loadDriver3("mysql2/promise");
    const conn = await mysql.createConnection({
      host: cfg.host || "127.0.0.1",
      port: Number(cfg.port) || 3306,
      user: cfg.user,
      password: cfg.password,
      database: cfg.database,
      connectTimeout: timeoutMs
    });
    await conn.ping();
    entry = { type, client: conn };
  } else if (type === "postgres") {
    const { Client } = loadDriver3("pg");
    const client = new Client({
      host: cfg.host || "127.0.0.1",
      port: Number(cfg.port) || 5432,
      user: cfg.user,
      password: cfg.password,
      database: cfg.database,
      connectionTimeoutMillis: timeoutMs
    });
    await client.connect();
    entry = { type, client };
  } else {
    const mssql = loadDriver3("mssql");
    const pool = await mssql.connect({
      server: cfg.host || "127.0.0.1",
      port: Number(cfg.port) || void 0,
      user: cfg.user,
      password: cfg.password,
      database: cfg.database,
      connectionTimeout: timeoutMs,
      requestTimeout: Math.max(timeoutMs, 3e4),
      options: { trustServerCertificate: true, encrypt: false }
    });
    entry = { type, client: pool };
  }
  const handle = `db_${nextHandle++}`;
  connections.set(handle, entry);
  return { handle };
}
async function dbQuery(handle, sqlText, params = []) {
  const entry = connections.get(handle);
  if (!entry) throw new Error(`\u6570\u636E\u5E93\u8FDE\u63A5\u4E0D\u5B58\u5728\u6216\u5DF2\u5173\u95ED\uFF08${handle}\uFF09\uFF1A\u8BF7\u5148\u6267\u884C\u300C\u8FDE\u63A5\u6570\u636E\u5E93\u300D`);
  const list = Array.isArray(params) ? params : [];
  const { text, style } = translatePlaceholders(entry.type, sqlText);
  const query = isQuerySql(sqlText);
  if (entry.type === "sqlite") {
    const db = entry.client;
    if (query) {
      const stmt = db.prepare(text);
      try {
        if (list.length) stmt.bind(list);
        const rows = [];
        while (stmt.step()) rows.push(stmt.getAsObject());
        return { rows, rowCount: rows.length };
      } finally {
        stmt.free();
      }
    }
    db.run(text, list);
    const affected2 = db.getRowsModified();
    entry.dirty = true;
    if (entry.file) {
      fs6.writeFileSync(entry.file, Buffer.from(db.export()));
      entry.dirty = false;
    }
    return { rowCount: affected2, affected: affected2 };
  }
  if (entry.type === "mysql") {
    const [result2] = await entry.client.execute(text, list);
    if (Array.isArray(result2)) return { rows: result2, rowCount: result2.length };
    return { rowCount: Number(result2?.affectedRows) || 0, affected: Number(result2?.affectedRows) || 0 };
  }
  if (entry.type === "postgres") {
    const res = await entry.client.query(text, list);
    return { rows: res.rows, rowCount: res.rowCount ?? res.rows?.length ?? 0, affected: res.command !== "SELECT" ? res.rowCount : void 0 };
  }
  const request = entry.client.request();
  list.forEach((v, i) => request.input(`p${i + 1}`, v));
  const result = await request.query(text);
  const affected = Array.isArray(result.rowsAffected) ? result.rowsAffected[0] : void 0;
  return { rows: result.recordset, rowCount: result.recordset?.length ?? 0, affected };
}
async function dbClose(handle) {
  const entry = connections.get(handle);
  if (!entry) return { success: false };
  connections.delete(handle);
  try {
    if (entry.type === "sqlite") {
      if (entry.dirty && entry.file) {
        fs6.writeFileSync(entry.file, Buffer.from(entry.client.export()));
      }
      entry.client.close();
    } else if (entry.type === "mysql") {
      await entry.client.end();
    } else if (entry.type === "postgres") {
      await entry.client.end();
    } else {
      await entry.client.close();
    }
  } catch {
  }
  return { success: true };
}
function registerDbIPC(ipcMain4) {
  ipcMain4.handle("db:connect", async (_e, cfg) => dbConnect(cfg));
  ipcMain4.handle("db:query", async (_e, handle, sqlText, params) => dbQuery(handle, sqlText, params));
  ipcMain4.handle("db:close", async (_e, handle) => dbClose(handle));
}

// electron/process-powershell.ts
function psQuote(s) {
  return `'${String(s ?? "").replace(/'/g, "''")}'`;
}
function buildStartProcessScript(opts) {
  const file = String(opts.filePath || "").trim();
  if (!file) throw new Error("\u7F3A\u5C11\u8981\u542F\u52A8\u7684\u7A0B\u5E8F\u8DEF\u5F84");
  const args = String(opts.args || "").trim();
  const argList = args ? ` -ArgumentList @(${args.split(/\s+/).map(psQuote).join(", ")})` : "";
  const workDir = opts.workDir ? ` -WorkingDirectory ${psQuote(opts.workDir)}` : "";
  const style = opts.windowStyle && opts.windowStyle !== "normal" ? ` -WindowStyle ${opts.windowStyle}` : "";
  const wait = opts.waitForExit ? " -Wait" : "";
  return [
    `$p = Start-Process -FilePath ${psQuote(file)}${argList}${workDir}${style}${wait} -PassThru`,
    'Write-Output ("PID:" + $p.Id)',
    'if ($p.HasExited) { Write-Output ("EXIT:" + $p.ExitCode) }'
  ].join("; ");
}
function buildKillProcessScript(target) {
  const t = String(target || "").trim();
  if (!t) throw new Error("\u7F3A\u5C11\u8981\u7ED3\u675F\u7684\u8FDB\u7A0B\uFF08\u540D\u79F0\u6216 PID\uFF09");
  const isPid = /^\d+$/.test(t);
  const matcher = isPid ? `-Id ${parseInt(t, 10)}` : `-Name ${psQuote(t.replace(/\.exe$/i, ""))}`;
  return [
    "$targets = @(Get-Process " + matcher + " -ErrorAction SilentlyContinue)",
    "$n = $targets.Count",
    "if ($n -gt 0) { $targets | Stop-Process -Force -ErrorAction SilentlyContinue }",
    "Write-Output (@{killed = $n; target = " + psQuote(t) + "} | ConvertTo-Json -Compress)"
  ].join("\r\n");
}
function buildListProcessScript(nameFilter) {
  const f = String(nameFilter || "").trim();
  const where = f ? ` | Where-Object { $_.ProcessName -like ${psQuote("*" + f.replace(/[*?]/g, "") + "*")} }` : "";
  return [
    `$list = @(Get-Process${where} | Select-Object -First 200 ProcessName, Id, @{n = "memMB"; e = { [math]::Round($_.WorkingSet64 / 1MB, 1) }}, MainWindowTitle)`,
    "Write-Output ($list | ConvertTo-Json -Compress -Depth 3)"
  ].join("\r\n");
}

// electron/main.ts
var mainWindow = null;
var robotSession = null;
function createWindow() {
  mainWindow = new import_electron4.BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1e3,
    minHeight: 600,
    title: "Free-RPA",
    icon: path8.join(__dirname, "../public/icon.ico"),
    backgroundColor: "#1e1e1e",
    webPreferences: {
      preload: path8.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false
    },
    frame: false,
    titleBarStyle: "hidden"
  });
  if (process.env.NODE_ENV === "development" || process.env.VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL || "http://localhost:5173");
    mainWindow.webContents.openDevTools();
  } else {
    mainWindow.loadFile(path8.join(__dirname, "../dist/index.html"));
  }
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
  registerBrowserIPC(mainWindow);
  registerSchedulerIPC(mainWindow);
  schedulerManager.start();
  registerMailIPC(import_electron4.ipcMain);
  registerOfficeIPC(import_electron4.ipcMain);
  registerDbIPC(import_electron4.ipcMain);
  registerProcessIPC();
  startExtensionPickServer();
}
var EXT_NAME = "Free-RPA Picker";
var EXT_REGISTRY_BASE = {
  chrome: "HKCU\\Software\\Google\\Chrome\\Extensions",
  edge: "HKCU\\Software\\Microsoft\\Edge\\Extensions"
};
var LEGACY_POLICY_KEYS = {
  chrome: [
    "HKCU\\Software\\Policies\\Google\\Chrome\\ExtensionInstallForcelist",
    "HKCU\\Software\\Policies\\Google\\Chrome\\ExtensionInstallSources",
    "HKCU\\Software\\Google\\Chrome\\ExtensionInstallForcelist",
    "HKCU\\Software\\Google\\Chrome\\ExtensionInstallSources"
  ],
  edge: [
    "HKCU\\Software\\Policies\\Microsoft\\Edge\\ExtensionInstallForcelist",
    "HKCU\\Software\\Policies\\Microsoft\\Edge\\ExtensionInstallSources",
    "HKCU\\Software\\Microsoft\\Edge\\ExtensionInstallForcelist",
    "HKCU\\Software\\Microsoft\\Edge\\ExtensionInstallSources"
  ]
};
function collectFiles(dir, out = []) {
  for (const e of fs7.readdirSync(dir, { withFileTypes: true })) {
    const full = path8.join(dir, e.name);
    if (e.isDirectory()) collectFiles(full, out);
    else out.push(full);
  }
  return out;
}
function copyDirSync(src, dest) {
  fs7.mkdirSync(dest, { recursive: true });
  for (const e of fs7.readdirSync(src, { withFileTypes: true })) {
    const s = path8.join(src, e.name), d = path8.join(dest, e.name);
    if (e.isDirectory()) copyDirSync(s, d);
    else fs7.copyFileSync(s, d);
  }
}
function resolveExtensionSourceDir() {
  const candidates = [
    path8.join(import_electron4.app.getAppPath(), "browser-extension"),
    path8.join(__dirname, "..", "browser-extension"),
    path8.join(process.resourcesPath || "", "browser-extension")
  ];
  for (const dir of candidates) {
    try {
      if (dir && fs7.existsSync(path8.join(dir, "manifest.json"))) return dir;
    } catch {
    }
  }
  throw new Error("\u672A\u627E\u5230 browser-extension \u63D2\u4EF6\u6E90\u76EE\u5F55\uFF08\u8D44\u6E90\u7F3A\u5931\uFF0C\u8BF7\u91CD\u65B0\u6253\u5305\uFF09");
}
function pluginHostDir() {
  return path8.join(import_electron4.app.getPath("userData"), "plugin-host");
}
function appIdFromSpki(spkiDer) {
  return crypto.createHash("sha256").update(spkiDer).digest().subarray(0, 16).toString("hex").replace(/[0-9a-f]/g, (c) => "abcdefghijklmnop"[parseInt(c, 16)]);
}
function dirFingerprint(dir) {
  const hash = crypto.createHash("sha256");
  for (const f of collectFiles(dir).sort()) {
    hash.update(path8.relative(dir, f));
    hash.update(fs7.readFileSync(f));
  }
  return hash.digest("hex");
}
function resolveExtensionKeySeed() {
  const candidates = [
    path8.join(import_electron4.app.getAppPath(), "build-assets", "extension-key.pem"),
    path8.join(__dirname, "..", "build-assets", "extension-key.pem"),
    path8.join(process.resourcesPath || "", "build-assets", "extension-key.pem")
  ];
  for (const seed of candidates) {
    try {
      if (seed && fs7.existsSync(seed)) return seed;
    } catch {
    }
  }
  return null;
}
async function ensureExtensionPackage(force = false) {
  const hostDir = pluginHostDir();
  fs7.mkdirSync(hostDir, { recursive: true });
  const crxPath = path8.join(hostDir, "extension.crx");
  const zipPath = path8.join(hostDir, "extension.zip");
  const keyPath = path8.join(hostDir, "key.pem");
  const xmlPath = path8.join(hostDir, "updates.xml");
  const src = resolveExtensionSourceDir();
  const manifest = JSON.parse(fs7.readFileSync(path8.join(src, "manifest.json"), "utf-8"));
  if (!fs7.existsSync(keyPath)) {
    const seed = resolveExtensionKeySeed();
    if (!seed) throw new Error("\u7F3A\u5C11\u5185\u7F6E\u63D2\u4EF6\u7B7E\u540D\u79C1\u94A5(build-assets/extension-key.pem)\uFF0C\u65E0\u6CD5\u6253\u5305\u63D2\u4EF6");
    fs7.copyFileSync(seed, keyPath);
  }
  let appId = "";
  try {
    const priv = crypto.createPrivateKey(fs7.readFileSync(keyPath));
    appId = appIdFromSpki(crypto.createPublicKey(priv).export({ type: "spki", format: "der" }));
    if (manifest.key) {
      const manifestAppId = appIdFromSpki(Buffer.from(manifest.key, "base64"));
      if (manifestAppId !== appId) {
        throw new Error(`\u63D2\u4EF6\u7B7E\u540D\u79C1\u94A5\u4E0E manifest.json \u7684 key \u4E0D\u5339\u914D\uFF08\u79C1\u94A5=${appId}\uFF0Cmanifest=${manifestAppId}\uFF09\uFF1A\u6D4F\u89C8\u5668\u4F1A\u62D2\u7EDD\u5B89\u88C5\uFF0C\u8BF7\u6062\u590D build-assets/extension-key.pem \u6216\u66F4\u65B0 manifest.key`);
      }
    }
  } catch (err) {
    if (String(err.message || "").includes("\u4E0D\u5339\u914D")) throw err;
    throw new Error(`\u63D2\u4EF6\u7B7E\u540D\u79C1\u94A5\u4E0D\u53EF\u7528\uFF1A${err.message}`);
  }
  const extSrc = path8.join(hostDir, "ext-src");
  copyDirSync(src, extSrc);
  if (!fs7.existsSync(path8.join(extSrc, "manifest.json"))) {
    throw new Error("\u63D2\u4EF6\u6E90\u6587\u4EF6\u590D\u5236\u5931\u8D25\uFF1A\u7F3A\u5C11 manifest.json");
  }
  if (!fs7.existsSync(path8.join(extSrc, "smart-locator.js"))) {
    throw new Error("\u63D2\u4EF6\u6E90\u6587\u4EF6\u7F3A\u5931 smart-locator.js\uFF1A\u8BF7\u5148\u6267\u884C npm run electron:compile");
  }
  const fingerprint = dirFingerprint(extSrc);
  const stampPath = path8.join(hostDir, "source.hash");
  const stamped = fs7.existsSync(stampPath) ? fs7.readFileSync(stampPath, "utf-8").trim() : "";
  const srcVersion = String(manifest.version || "").trim();
  const declaredVersion = (() => {
    try {
      return String(readUpdateManifest(hostDir)?.version || "").trim();
    } catch {
      return "";
    }
  })();
  const versionMismatch = !!srcVersion && declaredVersion !== srcVersion;
  const needBuild = force || stamped !== fingerprint || versionMismatch || !fs7.existsSync(crxPath) || !fs7.existsSync(xmlPath);
  if (needBuild) {
    const writeCRX3 = require_crx3();
    await writeCRX3(collectFiles(extSrc), {
      crxPath,
      zipPath,
      keyPath,
      xmlPath,
      crxURL: `${PICK_BASE}/extension.crx`,
      browserVersion: "80.0",
      name: EXT_NAME
    });
    if (!fs7.existsSync(crxPath)) throw new Error("CRX \u6253\u5305\u5931\u8D25\uFF1A\u672A\u751F\u6210 extension.crx");
    fs7.writeFileSync(stampPath, fingerprint);
  }
  const parsed = readUpdateManifest(hostDir);
  if (!parsed) throw new Error("\u65E0\u6CD5\u89E3\u6790 updates.xml\uFF08\u63D2\u4EF6\u6E05\u5355\u635F\u574F\uFF0C\u8BF7\u91CD\u8BD5\uFF09");
  if (parsed.appId !== appId) throw new Error(`updates.xml \u4E2D\u7684\u6269\u5C55 ID(${parsed.appId}) \u4E0E\u7B7E\u540D\u79C1\u94A5(${appId}) \u4E0D\u4E00\u81F4`);
  if (srcVersion && String(parsed.version).trim() !== srcVersion) {
    throw new Error(`\u63D2\u4EF6\u7248\u672C\u4E0D\u4E00\u81F4\uFF1Amanifest.json \u4E3A ${srcVersion}\uFF0C\u4F46\u751F\u6210\u7684 updates.xml \u4E3A ${parsed.version}\u3002\u8BF7\u5220\u9664 ${hostDir} \u540E\u91CD\u8BD5`);
  }
  const crxMagic = fs7.readFileSync(crxPath).subarray(0, 4).toString("latin1");
  if (crxMagic !== "Cr24") throw new Error("\u751F\u6210\u7684\u6587\u4EF6\u4E0D\u662F\u5408\u6CD5 CRX3 \u5305\uFF08\u7F3A\u5C11 Cr24 \u6587\u4EF6\u5934\uFF09");
  return { appId, version: srcVersion || parsed.version, crxPath, xmlPath };
}
var SYSTEM_EXE_CACHE = /* @__PURE__ */ new Map();
function systemExe(name) {
  const cached = SYSTEM_EXE_CACHE.get(name);
  if (cached) return cached;
  const winDir = process.env.SystemRoot || process.env.windir || "C:Windows";
  const candidates = [
    path8.join(winDir, "System32", name),
    path8.join(winDir, "Sysnative", name),
    // 32 位进程在 64 位系统上访问 System32 的别名
    path8.join(winDir, "SysWOW64", name),
    // 64 位进程调用 32 位工具
    path8.join(winDir, name)
  ];
  for (const c of candidates) {
    try {
      if (fs7.existsSync(c)) {
        SYSTEM_EXE_CACHE.set(name, c);
        return c;
      }
    } catch {
    }
  }
  SYSTEM_EXE_CACHE.set(name, name);
  return name;
}
function regExec(args) {
  return new Promise((resolve6, reject) => {
    (0, import_child_process.execFile)(systemExe("reg.exe"), args, (err, stdout) => err ? reject(err) : resolve6(stdout || ""));
  });
}
async function clearLegacyPolicyKeys(browser, appId) {
  let cleaned = 0;
  for (const key of LEGACY_POLICY_KEYS[browser]) {
    try {
      const listing = await regExec(["query", key]);
      for (const line of listing.split(/\r?\n/)) {
        const m = line.match(/^\s+(\S+)\s+REG_SZ\s+(\S+)\s*$/);
        if (!m) continue;
        const [, valueName, valueData] = m;
        const isOurs = valueData.includes(PICK_BASE) || !!appId && valueName === appId;
        if (!isOurs) continue;
        await regExec(["delete", key, "/v", valueName, "/f"]).catch(() => {
        });
        cleaned++;
      }
    } catch {
    }
  }
  return cleaned;
}
async function readExternalRegistration(browser, appId) {
  try {
    const key = `${EXT_REGISTRY_BASE[browser]}\\${appId}`;
    const out = await regExec(["query", key]);
    const pathVal = (out.match(/path\s+REG_SZ\s+(.+)/) || [])[1];
    const versionVal = (out.match(/version\s+REG_SZ\s+(.+)/) || [])[1];
    if (!pathVal) return null;
    return { path: pathVal.trim(), version: (versionVal || "").trim() };
  } catch {
    return null;
  }
}
function isBrowserRunning(browser) {
  try {
    const out = require("child_process").execFileSync(
      systemExe("tasklist.exe"),
      ["/FI", `IMAGENAME eq ${browser === "edge" ? "msedge.exe" : "chrome.exe"}`],
      { timeout: 8e3, windowsHide: true }
    );
    return String(out).toLowerCase().includes(browser === "edge" ? "msedge.exe" : "chrome.exe");
  } catch {
    return false;
  }
}
function watchForBrowserClose(browsers, appId, timeoutMs = 10 * 60 * 1e3) {
  const pending = new Set(browsers);
  const started = Date.now();
  const timer = setInterval(() => {
    for (const b of [...pending]) {
      if (isBrowserRunning(b)) continue;
      const cleared = clearExternalUninstallBlock(b, appId, import_electron4.app.getPath("home"));
      pending.delete(b);
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("extension:auto-cleanup", { browser: b, cleared });
      }
    }
    if (!pending.size || Date.now() - started > timeoutMs) clearInterval(timer);
  }, 5e3);
  timer.unref?.();
}
function extensionsPageUrl(browser, appId) {
  const base = browser === "edge" ? "edge://extensions/" : "chrome://extensions/";
  return appId ? `${base}?id=${appId}` : base;
}
import_electron4.ipcMain.handle("extension:open-extensions-page", async (_, browser) => {
  const exe = findBrowserExe(browser);
  if (!exe) return { success: false, error: `\u672A\u627E\u5230 ${browser === "edge" ? "Edge" : "Chrome"}` };
  const appId = readUpdateManifest(pluginHostDir())?.appId || "";
  const url = extensionsPageUrl(browser, appId);
  try {
    await new Promise((resolve6, reject) => {
      (0, import_child_process.execFile)(exe, [url], { timeout: 1e4, windowsHide: true }, (err) => err ? reject(err) : resolve6());
    });
  } catch {
    try {
      const { spawn } = require("child_process");
      spawn(exe, [url], { detached: true, stdio: "ignore" }).unref();
    } catch {
    }
  }
  return { success: true, url };
});
function sleepMs(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
async function ensurePickServer() {
  for (let i = 0; i < 20 && !pickServerListening; i++) await sleepMs(150);
  if (pickServerListening) return;
  try {
    const res = await verifyExtensionServing(PICK_BASE, 2e3);
    if (res.ok) return;
  } catch {
  }
  throw new Error(`\u672C\u5730\u63D2\u4EF6\u670D\u52A1\u672A\u5C31\u7EEA\uFF08\u7AEF\u53E3 ${PICK_PORT} \u53EF\u80FD\u88AB\u5176\u4ED6\u7A0B\u5E8F\u5360\u7528\uFF09\uFF0C\u8BF7\u91CD\u542F Free-RPA \u540E\u91CD\u8BD5`);
}
function freeTcpPort() {
  return new Promise((resolve6, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const port = srv.address().port;
      srv.close(() => resolve6(port));
    });
  });
}
function httpGetJson(url, timeoutMs = 2e3) {
  return new Promise((resolve6, reject) => {
    const req = http2.get(url, { timeout: timeoutMs }, (res) => {
      let body = "";
      res.on("data", (c) => {
        body += c;
      });
      res.on("end", () => {
        try {
          resolve6(JSON.parse(body));
        } catch (err) {
          reject(err);
        }
      });
    });
    req.on("timeout", () => req.destroy(new Error("\u8C03\u8BD5\u7AEF\u53E3\u65E0\u54CD\u5E94")));
    req.on("error", reject);
  });
}
async function waitForCdp(port, timeoutMs = 25e3) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const info = await httpGetJson(`http://127.0.0.1:${port}/json/version`, 1500);
      if (info?.webSocketDebuggerUrl || info?.Browser) return true;
    } catch {
    }
    await sleepMs(400);
  }
  return false;
}
function findBrowserExe(browser) {
  const candidates = browser === "edge" ? [
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe"
  ] : [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    path8.join(import_electron4.app.getPath("home"), "AppData", "Local", "Google", "Chrome", "Application", "chrome.exe")
  ];
  return candidates.find((c) => {
    try {
      return fs7.existsSync(c);
    } catch {
      return false;
    }
  }) || null;
}
function pickerProfileDir(browser) {
  const name = browser === "edge" ? "picker-profile-edge" : browser === "chromium" ? "picker-profile-chromium" : "picker-profile-chrome";
  return path8.join(import_electron4.app.getPath("userData"), name);
}
function findChromiumExe() {
  const candidates = [];
  try {
    const pw = require("playwright");
    const exe = pw.chromium?.executablePath?.();
    if (exe) candidates.push(exe);
  } catch {
  }
  const home = import_electron4.app.getPath("home");
  const localApp = process.env.LOCALAPPDATA || path8.join(home, "AppData", "Local");
  const pwRoots = [
    path8.join(localApp, "ms-playwright"),
    path8.join(home, ".box-agent", "browsers"),
    path8.join(process.resourcesPath || "", "ms-playwright")
  ];
  for (const root of pwRoots) {
    try {
      if (!fs7.existsSync(root)) continue;
      for (const d of fs7.readdirSync(root)) {
        if (!/^chromium-/.test(d)) continue;
        candidates.push(path8.join(root, d, "chrome-win64", "chrome.exe"));
        candidates.push(path8.join(root, d, "chrome-win", "chrome.exe"));
      }
    } catch {
    }
  }
  candidates.push(
    "C:Program FilesChromiumApplicationchrome.exe",
    "C:Program Files (x86)ChromiumApplicationchrome.exe",
    path8.join(localApp, "Chromium", "Application", "chrome.exe")
  );
  for (const c of candidates) {
    try {
      if (c && fs7.existsSync(c)) return c;
    } catch {
    }
  }
  return null;
}
function clearStaleProfileLocks(profileDir) {
  const cleared = [];
  const names = ["SingletonLock", "SingletonCookie", "SingletonSocket", "lockfile"];
  for (const n of names) {
    const p = path8.join(profileDir, n);
    try {
      if (!fs7.existsSync(p)) continue;
      fs7.rmSync(p, { recursive: true, force: true });
      cleared.push(n);
    } catch {
    }
  }
  return cleared;
}
function clearStaleExtensionScriptCache(profileDir) {
  try {
    const dir = path8.join(profileDir, "Default", "Service Worker", "ScriptCache");
    if (!fs7.existsSync(dir)) return false;
    fs7.rmSync(dir, { recursive: true, force: true });
    return true;
  } catch {
    return false;
  }
}
function findRunningDebugPort(browser, profileDir) {
  const exeName = browser === "edge" ? "msedge.exe" : "chrome.exe";
  try {
    const { execFileSync } = require("child_process");
    const out = execFileSync(systemExe("powershell.exe"), [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `Get-CimInstance Win32_Process -Filter "Name='${exeName}'" | Select-Object -ExpandProperty CommandLine`
    ], { encoding: "utf-8", timeout: 8e3 });
    const norm = (v) => v.replace(/[\\/]+/g, "\\").toLowerCase();
    const wantProfile = norm(profileDir);
    for (const line of out.split(/\r?\n/)) {
      if (!line || !line.includes("--remote-debugging-port")) continue;
      if (!norm(line).includes(wantProfile)) continue;
      const m = line.match(/--remote-debugging-port=(\d+)/);
      if (m) return parseInt(m[1], 10);
    }
  } catch {
  }
  return null;
}
async function debugPortAlive(port) {
  try {
    const info = await httpGetJson(`http://127.0.0.1:${port}/json/version`, 1200);
    return !!(info?.webSocketDebuggerUrl || info?.Browser);
  } catch {
    return false;
  }
}
function extensionInstalledInProfile(browser, appId) {
  const dir = path8.join(pickerProfileDir(browser), "Default", "Extensions", appId);
  try {
    return fs7.existsSync(dir) && fs7.readdirSync(dir).length > 0;
  } catch {
    return false;
  }
}
async function launchBrowserWithExtension(browser = "chromium", opts = {}) {
  const steps = [];
  try {
    const isChromium = browser === "chromium";
    const label = isChromium ? "\u5185\u7F6E Chromium" : browser === "edge" ? "Edge" : "Chrome";
    const exe = isChromium ? findChromiumExe() : findBrowserExe(browser);
    if (!exe) {
      steps.push({
        name: "\u67E5\u627E\u6D4F\u89C8\u5668",
        ok: false,
        detail: isChromium ? "\u672A\u627E\u5230\u5185\u7F6E Chromium\uFF08Playwright \u6D4F\u89C8\u5668\u672A\u5B89\u88C5\uFF0C\u8BF7\u6267\u884C npx playwright install chromium\uFF09" : `\u672A\u627E\u5230 ${label}`
      });
      return { success: false, steps };
    }
    steps.push({ name: "\u67E5\u627E\u6D4F\u89C8\u5668", ok: true, detail: exe });
    const pkg = await ensureExtensionPackage();
    const extSrc = path8.join(pluginHostDir(), "ext-src");
    const installed = isChromium ? fs7.existsSync(path8.join(extSrc, "manifest.json")) : extensionInstalledInProfile(browser, pkg.appId);
    steps.push({
      name: "\u63D2\u4EF6\u72B6\u6001",
      ok: true,
      detail: installed ? isChromium ? `\u62FE\u53D6\u63D2\u4EF6\u5C06\u968F\u6D4F\u89C8\u5668\u542F\u52A8\u81EA\u52A8\u52A0\u8F7D\uFF08${pkg.appId}\uFF09\uFF0C\u65E0\u9700\u4EFB\u4F55\u624B\u52A8\u786E\u8BA4` : `\u62FE\u53D6\u63D2\u4EF6\u5DF2\u5C31\u7EEA\uFF08${pkg.appId}\uFF09` : "\u8BE5\u4E13\u7528\u914D\u7F6E\u91CC\u8FD8\u6CA1\u88C5\u62FE\u53D6\u63D2\u4EF6\uFF1B\u975E\u5546\u5E97\u6765\u6E90\u7684\u63D2\u4EF6\u88C5\u4E0A\u4E5F\u591A\u534A\u4F1A\u88AB\u7981\u6B62\u542F\u7528\uFF08\u5B9E\u6D4B Chrome 153 \u7684\u5F00\u5173\u662F\u7F6E\u7070\u7684\uFF09\uFF0C\u8981\u7528\u63D2\u4EF6\u62FE\u53D6\u8BF7\u6539\u7528\u300C\u514D\u542F\u7528\u62FE\u53D6\u6D4F\u89C8\u5668\u300D\uFF08\u96F6\u70B9\u51FB\uFF09"
    });
    const profile = pickerProfileDir(browser);
    fs7.mkdirSync(profile, { recursive: true });
    const { spawn } = require("child_process");
    let port = 0;
    let reused = false;
    let child = null;
    const runningPort = findRunningDebugPort(browser, profile);
    if (runningPort && await debugPortAlive(runningPort)) {
      port = runningPort;
      reused = true;
      steps.push({ name: `\u590D\u7528\u5DF2\u8FD0\u884C\u7684 ${label}`, ok: true, detail: `\u8BE5\u914D\u7F6E\u5DF2\u5728\u8FD0\u884C\uFF0C\u590D\u7528\u8C03\u8BD5\u7AEF\u53E3 127.0.0.1:${port}` });
    } else {
      const cleared = clearStaleProfileLocks(profile);
      if (cleared.length) steps.push({ name: "\u6E05\u7406\u6B8B\u7559\u9501", ok: true, detail: `\u5DF2\u6E05\u9664 ${cleared.join("\u3001")}\uFF08\u4E0A\u6B21\u672A\u6B63\u5E38\u9000\u51FA\u7684\u9057\u7559\uFF09` });
      if (isChromium && clearStaleExtensionScriptCache(profile)) {
        steps.push({ name: "\u5237\u65B0\u63D2\u4EF6\u811A\u672C\u7F13\u5B58", ok: true, detail: "\u5DF2\u6E05\u6389\u4E0A\u4E00\u6B21\u7F13\u5B58\u7684\u6269\u5C55\u540E\u53F0\u811A\u672C\uFF0C\u786E\u4FDD\u8DD1\u7684\u662F\u5F53\u524D\u7248\u672C\u7684\u62FE\u53D6\u63D2\u4EF6" });
      }
      port = await freeTcpPort();
      const launchArgs = [
        `--remote-debugging-port=${port}`,
        `--user-data-dir=${profile}`,
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-session-crashed-bubble"
      ];
      if (isChromium) {
        launchArgs.push(`--disable-extensions-except=${extSrc}`, `--load-extension=${extSrc}`);
      }
      launchArgs.push("about:blank");
      child = spawn(exe, launchArgs, { detached: true, stdio: "ignore" });
      child.unref();
      steps.push({ name: `\u542F\u52A8 ${label}`, ok: true, detail: `\u8C03\u8BD5\u7AEF\u53E3 ${port}\uFF0C\u72EC\u7ACB\u914D\u7F6E ${profile}` });
    }
    let ready = await waitForCdp(port, reused ? 4e3 : 12e3);
    if (!ready && !reused) {
      const fallback = findRunningDebugPort(browser, profile);
      if (fallback && fallback !== port && await debugPortAlive(fallback)) {
        port = fallback;
        ready = true;
        steps.push({ name: "\u6539\u7528\u5DF2\u6709\u5B9E\u4F8B", ok: true, detail: `\u65B0\u8FDB\u7A0B\u88AB\u8F6C\u4EA4\u7ED9\u5DF2\u8FD0\u884C\u5B9E\u4F8B\uFF0C\u5DF2\u590D\u7528\u5176\u8C03\u8BD5\u7AEF\u53E3 ${port}` });
      }
    }
    if (!ready) {
      const alive = (() => {
        try {
          const o = require("child_process").execFileSync(systemExe("tasklist.exe"), ["/FI", `PID eq ${child?.pid}`], { encoding: "utf-8" });
          return !!child && o.includes(String(child.pid));
        } catch {
          return false;
        }
      })();
      const hint = alive ? `\u6D4F\u89C8\u5668\u8FDB\u7A0B\u4ECD\u5728\u4F46\u8C03\u8BD5\u7AEF\u53E3\u672A\u76D1\u542C\uFF1A\u8BE5\u914D\u7F6E\u53EF\u80FD\u88AB\u53E6\u4E00\u4E2A ${label} \u5B9E\u4F8B\u5360\u7528\uFF0C\u8BF7\u5B8C\u5168\u9000\u51FA ${label} \u540E\u91CD\u8BD5\uFF0C\u6216\u6539\u7528\u300C\u62FE\u53D6\u6D4F\u89C8\u5668\uFF08\u63A8\u8350\uFF09\u300D` : `\u6D4F\u89C8\u5668\u8FDB\u7A0B\u5DF2\u9000\u51FA\uFF1A${label} \u62D2\u7EDD\u4E86\u8C03\u8BD5\u6A21\u5F0F\u542F\u52A8\uFF08\u6B8B\u7559\u9501\u6216\u5B89\u5168\u8F6F\u4EF6\u62E6\u622A\uFF09\uFF0C\u5DF2\u81EA\u52A8\u6E05\u7406\u6B8B\u7559\u9501\uFF0C\u8BF7\u518D\u70B9\u4E00\u6B21`;
      steps.push({ name: "\u8C03\u8BD5\u7AEF\u53E3\u5C31\u7EEA", ok: false, detail: hint });
      try {
        child?.kill();
      } catch {
      }
      return { success: false, steps };
    }
    steps.push({ name: "\u8C03\u8BD5\u7AEF\u53E3\u5C31\u7EEA", ok: true, detail: `127.0.0.1:${port}` });
    let count = 0;
    let firstPageId = "";
    try {
      const res = await browserManager.attachCdp(browser, port);
      count = res.count;
      firstPageId = res.pageIds[res.pageIds.length - 1] || res.pageIds[0] || "";
      steps.push({ name: "\u63A5\u7BA1\u6807\u7B7E\u9875", ok: true, detail: `${count} \u4E2A\u6807\u7B7E\u9875\u5DF2\u6210\u4E3A\u300C\u7F51\u9875\u5BF9\u8C61\u300D\uFF08\u4E4B\u540E\u624B\u5DE5\u65B0\u5F00\u7684\u6807\u7B7E\u9875\u4E5F\u4F1A\u81EA\u52A8\u7EB3\u5165\uFF09` });
    } catch (err) {
      steps.push({ name: "\u63A5\u7BA1\u6807\u7B7E\u9875", ok: false, detail: err.message });
      return { success: false, steps };
    }
    let openedUrl = "";
    const wantUrl = (opts.openUrl || "").trim();
    if (/^https?:\/\//i.test(wantUrl)) {
      if (firstPageId) {
        try {
          await browserManager.navigateTo(firstPageId, wantUrl, "domcontentloaded");
          openedUrl = wantUrl;
          steps.push({ name: "\u6253\u5F00\u76EE\u6807\u9875\u9762", ok: true, detail: wantUrl });
        } catch (err) {
          steps.push({ name: "\u6253\u5F00\u76EE\u6807\u9875\u9762", ok: false, detail: `\u5DF2\u5728\u6D4F\u89C8\u5668\u91CC\u624B\u52A8\u6253\u5F00\u5373\u53EF\uFF1A${err.message}` });
        }
      } else {
        steps.push({ name: "\u6253\u5F00\u76EE\u6807\u9875\u9762", ok: false, detail: "\u6CA1\u6709\u53EF\u7528\u7684\u6807\u7B7E\u9875" });
      }
    }
    if (isChromium) {
      const marked = await markManagedPickerBrowser(pkg.appId);
      steps.push({
        name: "\u6807\u8BB0\u62FE\u53D6\u6D4F\u89C8\u5668",
        ok: marked,
        detail: marked ? "\u63D2\u4EF6\u5DF2\u6807\u8BB0\uFF1A\u62FE\u53D6\u65F6\u80FD\u51C6\u786E\u533A\u5206\u300C\u4F60\u81EA\u5DF1\u7684\u6D4F\u89C8\u5668\u300D\u4E0E\u300C\u514D\u542F\u7528\u62FE\u53D6\u6D4F\u89C8\u5668\u300D" : "\u63D2\u4EF6\u8FD8\u6CA1\u5C31\u7EEA\uFF0C\u672A\u80FD\u6253\u6807\uFF1B\u62FE\u53D6\u4ECD\u53EF\u7528\uFF0C\u4F46\u300C\u5728\u54EA\u4E2A\u6D4F\u89C8\u5668\u91CC\u62FE\u53D6\u300D\u53EF\u80FD\u663E\u793A\u4E0D\u51C6"
      });
    }
    steps.push({
      name: "\u5B8C\u6210",
      ok: true,
      detail: `\u5728\u300C\u83B7\u53D6\u5DF2\u6253\u5F00\u7F51\u9875\u300D\u8282\u70B9\u91CC\u5C31\u80FD\u9009\u5230\u8FD9\u4E9B\u6807\u7B7E\u9875\uFF1B\u63D2\u4EF6\u56FE\u6807\u53EF\u76F4\u63A5\u5728\u7F51\u9875\u4E0A\u62FE\u53D6\u5143\u7D20\u3002`
    });
    return { success: true, steps, exe, profile, port, pages: count, pageId: firstPageId, openedUrl, extensionInstalled: installed };
  } catch (err) {
    steps.push({ name: "\u51FA\u9519", ok: false, detail: err.message });
    return { success: false, steps, error: err.message };
  }
}
import_electron4.ipcMain.handle("extension:launch-browser", async (_, browser = "chromium") => launchBrowserWithExtension(browser));
async function markManagedPickerBrowser(appId) {
  for (let i = 0; i < 10; i++) {
    if (await browserManager.markManagedPicker("chromium", appId)) return true;
    await sleepMs(500);
  }
  return false;
}
import_electron4.ipcMain.handle("extension:pick-ready", async (_, opts) => {
  const hintUrl = (opts?.hintUrl || "").trim();
  const status = pickBridge.status();
  if (status.connected) {
    const r2 = await pickBridge.send({ type: "start-pick" }, { hintUrl, timeoutMs: 18e4, waitForClientMs: 3e3 });
    if (!r2.noClient) {
      return { ...r2, mode: r2.managed ? "managed-browser" : "own-browser" };
    }
  }
  const launch = await launchBrowserWithExtension("chromium", { openUrl: hintUrl });
  if (!launch.success) {
    const last = [...launch.steps || []].reverse().find((s) => !s.ok);
    return {
      ok: false,
      mode: "managed-browser",
      steps: launch.steps,
      error: `\u62FE\u53D6\u63D2\u4EF6\u672A\u8FDE\u63A5\uFF0C\u4E14\u65E0\u6CD5\u542F\u52A8\u514D\u542F\u7528\u62FE\u53D6\u6D4F\u89C8\u5668\uFF1A${last?.detail || launch.error || "\u672A\u77E5\u539F\u56E0"}`
    };
  }
  for (let i = 0; i < 30 && pickBridge.status().waiters === 0; i++) await sleepMs(500);
  if (pickBridge.status().waiters === 0) {
    return {
      ok: false,
      mode: "managed-browser",
      steps: launch.steps,
      error: "\u62FE\u53D6\u6D4F\u89C8\u5668\u5DF2\u542F\u52A8\uFF0C\u4F46\u63D2\u4EF6\u8FD8\u6CA1\u8FDE\u4E0A\u672C\u5730\u670D\u52A1\uFF1B\u8BF7\u7A0D\u7B49\u51E0\u79D2\u540E\u91CD\u8BD5\uFF08\u6216\u70B9\u300C\u63D2\u4EF6 \u25BE \u2192 \u8BCA\u65AD\u63D2\u4EF6\u5B89\u88C5\u72B6\u6001\u300D\uFF09"
    };
  }
  const r = await pickBridge.send({ type: "start-pick" }, { hintUrl: launch.openedUrl, timeoutMs: 18e4, waitForClientMs: 3e3 });
  return { ...r, mode: "managed-browser", steps: launch.steps, pageId: launch.pageId };
});
import_electron4.ipcMain.handle("extension:auto-install", async (_, browser) => {
  const steps = [];
  try {
    const pkg = await ensureExtensionPackage();
    steps.push({ name: "\u6253\u5305\u63D2\u4EF6 (CRX3)", ok: true, detail: `\u6269\u5C55ID: ${pkg.appId} v${pkg.version}` });
    const crxOk = fs7.existsSync(pkg.crxPath) && fs7.readFileSync(pkg.crxPath).subarray(0, 4).toString("latin1") === "Cr24";
    steps.push({ name: "\u63D2\u4EF6\u5305\u5B8C\u6574", ok: crxOk, detail: crxOk ? pkg.crxPath : "\u672A\u627E\u5230\u5408\u6CD5 extension.crx\uFF0C\u8BF7\u91CD\u65B0\u70B9\u51FB\u5B89\u88C5" });
    if (!crxOk) return { success: false, appId: pkg.appId, steps, error: "\u63D2\u4EF6\u5305\u7F3A\u5931" };
    const targets = browser ? [browser] : ["chrome", "edge"];
    let okAll = true;
    const watched = [];
    const pendingEnable = [];
    const offStoreBlocked = [];
    for (const b of targets) {
      const label = b === "edge" ? "Edge" : "Chrome";
      try {
        const running = isBrowserRunning(b);
        const blocked = isUninstallBlocked(b, pkg.appId, import_electron4.app.getPath("home"));
        const unblocked = running ? 0 : clearExternalUninstallBlock(b, pkg.appId, import_electron4.app.getPath("home"));
        if (blocked.blocked) {
          if (unblocked > 0) {
            steps.push({ name: `${label}\u300C\u5DF2\u79FB\u9664\u300D\u963B\u6B62\u8BB0\u5F55`, ok: true, detail: `\u5DF2\u6E05\u9664 ${unblocked} \u4E2A\u914D\u7F6E\uFF08\u5C31\u662F\u5B83\u8BA9\u4E4B\u524D\u300C\u88C5\u4E86\u4E5F\u4E0D\u51FA\u73B0\u300D\uFF09` });
          } else if (running) {
            watched.push(b);
            steps.push({ name: `${label}\u300C\u5DF2\u79FB\u9664\u300D\u963B\u6B62\u8BB0\u5F55`, ok: false, detail: "\u5B58\u5728\uFF0C\u4F46\u6D4F\u89C8\u5668\u6B63\u5728\u8FD0\u884C\u65E0\u6CD5\u6E05\u9664\uFF08Chromium \u4F1A\u5728\u9000\u51FA\u65F6\u628A\u8BE5\u8BB0\u5F55\u5199\u56DE\uFF09\u3002\u5173\u95ED\u6D4F\u89C8\u5668\u540E\u4F1A\u81EA\u52A8\u6E05\u6389" });
          } else {
            steps.push({ name: `${label}\u300C\u5DF2\u79FB\u9664\u300D\u963B\u6B62\u8BB0\u5F55`, ok: false, detail: "\u5B58\u5728\u4F46\u6E05\u9664\u5931\u8D25\uFF08\u914D\u7F6E\u88AB\u5360\u7528\uFF09\uFF0C\u8BF7\u5173\u95ED\u6D4F\u89C8\u5668\u540E\u91CD\u8BD5" });
          }
        }
        const cleaned = await clearLegacyPolicyKeys(b, pkg.appId);
        const key = `${EXT_REGISTRY_BASE[b]}\\${pkg.appId}`;
        await regExec(["add", key, "/v", "path", "/t", "REG_SZ", "/d", pkg.crxPath, "/f"]);
        await regExec(["add", key, "/v", "version", "/t", "REG_SZ", "/d", pkg.version, "/f"]);
        const reg = await readExternalRegistration(b, pkg.appId);
        const ok = !!reg && reg.path === pkg.crxPath && reg.version === pkg.version;
        if (!ok) okAll = false;
        steps.push({
          name: `\u6CE8\u518C\u5230 ${label}`,
          ok,
          detail: ok ? `${EXT_REGISTRY_BASE[b]}\\${pkg.appId} \u2192 ${pkg.crxPath}${cleaned ? `\uFF08\u987A\u5E26\u6E05\u7406\u4E86 ${cleaned} \u9879\u65E7\u7B56\u7565\uFF09` : ""}` : "\u6CE8\u518C\u8868\u5199\u5165\u6821\u9A8C\u5931\u8D25"
        });
        const state = readDefaultProfileState(b, pkg.appId, import_electron4.app.getPath("home"));
        if (!state.installed) {
          if (running) {
            watched.push(b);
            steps.push({ name: `${label} \u6D4F\u89C8\u5668\u5185\u72B6\u6001`, ok: false, detail: "\u5C1A\u672A\u88C5\u5165\uFF1A\u6D4F\u89C8\u5668\u6B63\u5728\u8FD0\u884C\uFF0C\u6CE8\u518C\u8868\u8981\u7B49\u5B83\u4E0B\u6B21\u542F\u52A8\u624D\u8BFB\u3002\u5B8C\u5168\u9000\u51FA\u540E\u91CD\u65B0\u6253\u5F00\u5373\u53EF\u88C5\u5165" });
          } else if (state.removedAfterInstall || blocked.blocked) {
            okAll = false;
            steps.push({ name: `${label} \u6D4F\u89C8\u5668\u5185\u72B6\u6001`, ok: false, detail: "\u5C1A\u672A\u88C5\u5165\uFF1A\u6B64\u524D\u7684\u300C\u5DF2\u79FB\u9664\u300D\u8BB0\u5F55\u6321\u4F4F\u4E86\u91CD\u88C5\uFF08\u89C1\u4E0A\u4E00\u6B65\uFF09" });
          } else {
            okAll = false;
            steps.push({ name: `${label} \u6D4F\u89C8\u5668\u5185\u72B6\u6001`, ok: false, detail: "\u5C1A\u672A\u88C5\u5165\uFF1A\u91CD\u65B0\u6253\u5F00\u6D4F\u89C8\u5668\u5373\u53EF\u81EA\u52A8\u88C5\u5165" });
          }
        } else if (state.enabled === true) {
          steps.push({ name: `${label} \u6D4F\u89C8\u5668\u5185\u72B6\u6001`, ok: true, detail: `\u5DF2\u88C5\u5165\u5E76\u5DF2\u542F\u7528 v${state.version}\uFF08${state.bestProfile}\uFF09\uFF0C\u53EF\u4EE5\u62FE\u53D6` });
        } else if (isOffStoreBlocked(state.disableReasons)) {
          offStoreBlocked.push(b);
          steps.push({
            name: `${label} \u6D4F\u89C8\u5668\u5185\u72B6\u6001`,
            ok: false,
            detail: `\u5DF2\u88C5\u5165 v${state.version}\uFF0C\u4F46\u6D4F\u89C8\u5668\u628A\u8FD9\u4E2A\u975E\u5546\u5E97\u63D2\u4EF6\u6807\u4E3A\u53EF\u7591\u5B89\u88C5\u5E76\u7981\u6B62\u542F\u7528\uFF08\u5F00\u5173\u7F6E\u7070\uFF0C\u8BE6\u60C5\u9875\u53EA\u6709\u300C\u4FDD\u7559 / \u79FB\u9664\u300D\uFF09\u2014\u2014\u8BF7\u6539\u7528\u300C\u514D\u542F\u7528\u62FE\u53D6\u6D4F\u89C8\u5668\u300D\u6216\u684C\u9762\u7248\u5185\u7F6E\u7A97\u53E3\u62FE\u53D6`
          });
        } else {
          pendingEnable.push(b);
          steps.push({
            name: `${label} \u6D4F\u89C8\u5668\u5185\u72B6\u6001`,
            ok: false,
            detail: `\u5DF2\u88C5\u5165 v${state.version} \u4F46\u672A\u542F\u7528 \u2014\u2014 ${describeDisableReasons(state.disableReasons) || "\u5728\u6269\u5C55\u9875\u70B9\u4E00\u6B21\u300C\u542F\u7528\u300D"}`
          });
        }
      } catch (err) {
        okAll = false;
        steps.push({ name: `\u6CE8\u518C\u5230 ${label}`, ok: false, detail: err.message });
      }
    }
    if (watched.length) watchForBrowserClose([...new Set(watched)], pkg.appId);
    let serverHint = "";
    try {
      await ensurePickServer();
    } catch (err) {
      serverHint = `\uFF08\u62FE\u53D6\u524D\u8BF7\u786E\u4FDD Free-RPA \u5728\u8FD0\u884C\uFF1A${err.message}\uFF09`;
    }
    const nameOf = (b) => b === "edge" ? "Edge" : "Chrome";
    const needRestart = watched.filter((b) => !pendingEnable.includes(b) && !offStoreBlocked.includes(b));
    steps.push({
      name: "\u5B8C\u6210",
      ok: okAll && pendingEnable.length === 0 && offStoreBlocked.length === 0,
      detail: offStoreBlocked.length ? `\u63D2\u4EF6\u5DF2\u88C5\u5165 ${offStoreBlocked.map(nameOf).join("\u3001")}\uFF0C\u4F46\u6D4F\u89C8\u5668\u628A\u8FD9\u4E2A\u975E\u5546\u5E97\u63D2\u4EF6\u6807\u4E3A\u53EF\u7591\u5B89\u88C5\u5E76\u7981\u6B62\u542F\u7528\uFF08\u5F00\u5173\u7F6E\u7070\uFF09\u3002\u8BF7\u6539\u7528\u300C\u514D\u542F\u7528\u62FE\u53D6\u6D4F\u89C8\u5668\u300D\uFF08\u96F6\u70B9\u51FB\uFF09\u6216\u684C\u9762\u7248\u5185\u7F6E\u7A97\u53E3\u62FE\u53D6\uFF1B\u4E5F\u53EF\u4EE5\u5728\u6269\u5C55\u9875\u70B9\u300C\u79FB\u9664\u300D\u6E05\u6389\u90A3\u5F20\u5361\u7247\u3002` : pendingEnable.length ? `\u63D2\u4EF6\u5DF2\u88C5\u5165 ${pendingEnable.map(nameOf).join("\u3001")}\uFF0C\u4F46\u6D4F\u89C8\u5668\u8981\u6C42\u4F60\u70B9\u4E00\u6B21\u300C\u542F\u7528\u300D\uFF08\u975E\u5546\u5E97\u6269\u5C55\u7684\u5B89\u5168\u786E\u8BA4\uFF0C\u53EA\u6B64\u4E00\u6B21\uFF1B\u542F\u7528\u540E\u4F1A\u8DE8\u7248\u672C\u81EA\u52A8\u66F4\u65B0\uFF09\u3002` : needRestart.length ? `\u5DF2\u6CE8\u518C\u5230 ${needRestart.map(nameOf).join("\u3001")}\uFF1B\u8BF7\u5B8C\u5168\u9000\u51FA\u8BE5\u6D4F\u89C8\u5668\uFF08\u542B\u6258\u76D8\u540E\u53F0\u8FDB\u7A0B\uFF09\u540E\u91CD\u65B0\u6253\u5F00\uFF0C\u63D2\u4EF6\u4F1A\u81EA\u52A8\u88C5\u5165\uFF08\u9000\u51FA\u540E\u6211\u4EEC\u4F1A\u81EA\u52A8\u6E05\u6389\u300C\u5DF2\u79FB\u9664\u300D\u963B\u6B62\u8BB0\u5F55\uFF09\u3002${serverHint}` : okAll ? `\u63D2\u4EF6\u5DF2\u5C31\u7EEA\uFF0C\u53EF\u4EE5\u62FE\u53D6\u3002${serverHint}` : "\u5B58\u5728\u5931\u8D25\u6B65\u9AA4\uFF0C\u8BF7\u67E5\u770B\u4E0A\u65B9\u660E\u7EC6"
    });
    return {
      success: okAll && pendingEnable.length === 0 && offStoreBlocked.length === 0,
      appId: pkg.appId,
      version: pkg.version,
      crxPath: pkg.crxPath,
      steps,
      actionNeeded: offStoreBlocked.length ? { type: "off-store-blocked", browsers: offStoreBlocked } : pendingEnable.length ? { type: "enable-in-browser", browsers: pendingEnable } : needRestart.length ? { type: "restart-browser", browsers: needRestart } : null
    };
  } catch (err) {
    steps.push({ name: "\u51FA\u9519", ok: false, detail: err.message });
    return { success: false, steps, error: err.message };
  }
});
import_electron4.ipcMain.handle("extension:diagnose", async () => {
  const steps = [];
  let appId = "";
  let version = "";
  const pendingEnable = [];
  const offStoreBlocked = [];
  const removedIn = [];
  try {
    const pkg = await ensureExtensionPackage();
    appId = pkg.appId;
    version = pkg.version;
    const crxOk = fs7.existsSync(pkg.crxPath) && fs7.readFileSync(pkg.crxPath).subarray(0, 4).toString("latin1") === "Cr24";
    steps.push({ name: "\u63D2\u4EF6\u5305", ok: crxOk, detail: `${pkg.appId} v${pkg.version} \u2192 ${pkg.crxPath}` });
  } catch (err) {
    steps.push({ name: "\u63D2\u4EF6\u5305", ok: false, detail: err.message });
    return { success: false, steps };
  }
  for (const b of ["chrome", "edge"]) {
    const label = b === "edge" ? "Edge" : "Chrome";
    const reg = await readExternalRegistration(b, appId);
    const regOk = !!reg && reg.version === version;
    steps.push({
      name: `${label} \u5B89\u88C5\u6CE8\u518C`,
      ok: regOk,
      detail: reg ? `${reg.path}\uFF08\u7248\u672C ${reg.version}${reg.version === version ? "" : `\uFF0C\u4E0E\u5F53\u524D\u5305 ${version} \u4E0D\u4E00\u81F4\uFF1A\u91CD\u5F00\u6D4F\u89C8\u5668\u4F1A\u81EA\u52A8\u66F4\u65B0`}\uFF09` : "\u672A\u6CE8\u518C\uFF1A\u8BF7\u70B9\u300C\u63D2\u4EF6 \u25BE \u2192 \u4E00\u952E\u5B89\u88C5\u63D2\u4EF6\u300D"
    });
    const state = readDefaultProfileState(b, appId, import_electron4.app.getPath("home"));
    const running = isBrowserRunning(b);
    const blocked = isUninstallBlocked(b, appId, import_electron4.app.getPath("home"));
    if (blocked.blocked) {
      steps.push({
        name: `${label}\u300C\u5DF2\u79FB\u9664\u300D\u963B\u6B62\u8BB0\u5F55`,
        ok: false,
        detail: `\u5B58\u5728\uFF08${blocked.profiles.join("\u3001")}\uFF09\uFF1A\u8FD9\u662F\u300C\u91CD\u542F\u6D4F\u89C8\u5668\u4E5F\u4E0D\u51FA\u73B0\u300D\u7684\u771F\u6B63\u539F\u56E0\uFF0C\u70B9\u300C\u63D2\u4EF6 \u25BE \u2192 \u4E00\u952E\u5B89\u88C5\u63D2\u4EF6\u300D\u4F1A\u5E2E\u4F60\u6E05\u6389\u5B83\uFF08\u9700\u5148\u5B8C\u5168\u9000\u51FA\u6D4F\u89C8\u5668\uFF09`
      });
    }
    steps.push({
      name: `${label} \u6D4F\u89C8\u5668\u5185\u72B6\u6001`,
      ok: state.installed && state.enabled !== false,
      detail: !state.installed ? blocked.blocked ? "\u672A\u88C5\u5165\uFF1A\u88AB\u4E0A\u9762\u7684\u300C\u5DF2\u79FB\u9664\u300D\u963B\u6B62\u8BB0\u5F55\u6321\u4F4F\uFF0C\u91CD\u88C5\u524D\u5FC5\u987B\u5148\u6E05\u6389\u5B83" : state.removedAfterInstall ? "\u88C5\u8FC7\u4F46\u5DF2\u88AB\u6D4F\u89C8\u5668\u79FB\u9664\uFF08\u591A\u89C1\u4E8E\u5B89\u88C5\u540E\u672A\u91CD\u542F\u6D4F\u89C8\u5668\u5C31\u52A8\u8FC7\u6CE8\u518C\u8868\uFF09\uFF1A\u5B8C\u5168\u9000\u51FA\u6D4F\u89C8\u5668\u540E\u91CD\u65B0\u6253\u5F00\u4F1A\u81EA\u52A8\u91CD\u88C5" : running ? "\u672A\u88C5\u5165\uFF1A\u6D4F\u89C8\u5668\u6B63\u5728\u8FD0\u884C\uFF0C\u8BF7\u5B8C\u5168\u9000\u51FA\u540E\u91CD\u65B0\u6253\u5F00\uFF0C\u4F1A\u81EA\u52A8\u88C5\u5165" : "\u672A\u88C5\u5165\uFF1A\u91CD\u65B0\u6253\u5F00\u6D4F\u89C8\u5668\u5373\u53EF\u81EA\u52A8\u88C5\u5165" : state.enabled === true ? `\u5DF2\u88C5\u5165\u5E76\u5DF2\u542F\u7528 v${state.version}\uFF08${state.bestProfile}\uFF09\uFF0C\u53EF\u4EE5\u62FE\u53D6` : isOffStoreBlocked(state.disableReasons) ? `\u5DF2\u88C5\u5165 v${state.version}\uFF0C\u4F46\u6D4F\u89C8\u5668\u628A\u8FD9\u4E2A\u975E\u5546\u5E97\u63D2\u4EF6\u6807\u4E3A\u53EF\u7591\u5B89\u88C5\u5E76\u7981\u6B62\u542F\u7528\uFF08\u5F00\u5173\u7F6E\u7070\uFF0C\u8BE6\u60C5\u9875\u53EA\u6709\u300C\u4FDD\u7559 / \u79FB\u9664\u300D\uFF09\u2014\u2014\u8BF7\u6539\u7528\u300C\u514D\u542F\u7528\u62FE\u53D6\u6D4F\u89C8\u5668\u300D\u6216\u5185\u7F6E\u7A97\u53E3\u62FE\u53D6` : `\u5DF2\u88C5\u5165 v${state.version}\uFF0C\u4F46\u672A\u542F\u7528 \u2014\u2014 ${describeDisableReasons(state.disableReasons) || "\u5728\u6269\u5C55\u9875\u70B9\u4E00\u6B21\u300C\u542F\u7528\u300D"}${running ? "\uFF08\u6539\u5B8C\u5F00\u5173\u8BB0\u5F97\u5237\u65B0\u6269\u5C55\u9875/\u91CD\u542F\u6D4F\u89C8\u5668\uFF09" : ""}`
    });
    if (state.installed && state.enabled === false) {
      if (isOffStoreBlocked(state.disableReasons)) offStoreBlocked.push(b);
      else pendingEnable.push(b);
    }
    if (!state.installed && state.removedAfterInstall) {
      removedIn.push(b);
    }
  }
  try {
    await ensurePickServer();
    steps.push({ name: "\u62FE\u53D6\u670D\u52A1", ok: true, detail: `${PICK_BASE} \u5728\u7EBF` });
  } catch (err) {
    steps.push({ name: "\u62FE\u53D6\u670D\u52A1", ok: false, detail: `${err.message}\uFF08\u62FE\u53D6\u65F6\u624D\u4F1A\u7528\u5230\uFF0C\u5B89\u88C5\u672C\u8EAB\u4E0D\u53D7\u5F71\u54CD\uFF09` });
  }
  const allOk = steps.every((s) => s.ok);
  return {
    success: allOk,
    appId,
    version,
    steps,
    actionNeeded: offStoreBlocked.length ? { type: "off-store-blocked", browsers: offStoreBlocked } : pendingEnable.length ? { type: "enable-in-browser", browsers: pendingEnable } : removedIn.length ? { type: "restart-browser", browsers: removedIn } : null
  };
});
import_electron4.ipcMain.handle("extension:auto-uninstall", async (_, appId, browser) => {
  const results = [];
  const targets = browser ? [browser] : ["chrome", "edge"];
  const id = appId || readUpdateManifest(pluginHostDir())?.appId || "";
  for (const b of targets) {
    const label = b === "edge" ? "Edge" : "Chrome";
    let ok = true;
    try {
      if (id) await regExec(["delete", `${EXT_REGISTRY_BASE[b]}\\${id}`, "/f"]).catch(() => {
      });
      await clearLegacyPolicyKeys(b, id);
      const still = id ? await readExternalRegistration(b, id) : null;
      if (still) ok = false;
    } catch {
      ok = false;
    }
    results.push({ name: label, ok });
  }
  return {
    success: results.every((r) => r.ok),
    browsers: results,
    note: "\u5DF2\u53D6\u6D88\u81EA\u52A8\u88C5\u5165\uFF1B\u5DF2\u5728\u6D4F\u89C8\u5668\u91CC\u88C5\u597D\u7684\u63D2\u4EF6\u8BF7\u5728 chrome://extensions \u6216 edge://extensions \u91CC\u624B\u52A8\u79FB\u9664"
  };
});
var pickServerListening = false;
var pickServerHandle = null;
var pickBridge = new PickBridge();
import_electron4.ipcMain.handle("extension:start-pick", async (_, opts) => {
  const status = pickBridge.status();
  if (!status.connected) {
    return {
      ok: false,
      error: "\u62FE\u53D6\u63D2\u4EF6\u672A\u8FDE\u63A5\u3002\u8BF7\u5728\u6D4F\u89C8\u5668\u6269\u5C55\u9875\u786E\u8BA4\u300CFree-RPA \u5143\u7D20\u62FE\u53D6\u5668\u300D\u5DF2\u542F\u7528\uFF0C\u5E76\u4FDD\u6301\u81F3\u5C11\u4E00\u4E2A\u7F51\u9875\u6807\u7B7E\u6253\u5F00\uFF1B\u4E5F\u53EF\u7528\u300C\u62FE\u53D6 Edge / Chrome\u300D\u542F\u52A8\u53EF\u63A5\u7BA1\u7684\u6D4F\u89C8\u5668\u3002"
    };
  }
  return pickBridge.send({ type: "start-pick" }, { hintUrl: opts?.hintUrl, timeoutMs: 18e4, waitForClientMs: 3e3 });
});
import_electron4.ipcMain.handle("extension:bridge-status", async () => pickBridge.status());
function handleExtensionPick(info) {
  let pageId = "";
  try {
    const matched = browserManager.matchPage({ url: info?.pageUrl || info?.url, title: info?.pageTitle || info?.title });
    if (matched) {
      pageId = matched.pageId;
      browserManager.setActivePage(matched.pageId);
    }
  } catch {
  }
  const payload = { ...info, pageId, source: "extension" };
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("extension:pick", payload);
  }
}
async function syncExtensionRegistration() {
  try {
    const pkg = await ensureExtensionPackage();
    for (const b of ["chrome", "edge"]) {
      const reg = await readExternalRegistration(b, pkg.appId);
      if (!reg) continue;
      if (reg.path !== pkg.crxPath) continue;
      if (!isBrowserRunning(b)) clearExternalUninstallBlock(b, pkg.appId, import_electron4.app.getPath("home"));
      if ((reg.version || "") === pkg.version) continue;
      await regExec(["add", `${EXT_REGISTRY_BASE[b]}\\${pkg.appId}`, "/v", "version", "/t", "REG_SZ", "/d", pkg.version, "/f"]).catch(() => {
      });
    }
  } catch {
  }
}
function startExtensionPickServer() {
  pickServerHandle = createPickServer({
    getHostDir: () => pluginHostDir(),
    onPick: handleExtensionPick,
    port: PICK_PORT,
    bridge: pickBridge
  });
  pickServerHandle.server.on("listening", () => {
    pickServerListening = true;
  });
  pickServerHandle.server.on("close", () => {
    pickServerListening = false;
  });
  pickServerHandle.server.on("error", () => {
    pickServerListening = false;
  });
  pickServerHandle.server.listen(PICK_PORT, "127.0.0.1");
}
var robotArg = resolveRobotFile(process.argv, path8.dirname(import_electron4.app.getPath("exe")), (p) => {
  try {
    return fs7.statSync(p).isFile();
  } catch {
    return false;
  }
});
import_electron4.app.whenReady().then(async () => {
  if (robotArg) {
    try {
      robotSession = new RobotSession(robotArg.file, { autoClose: robotArg.autoClose });
      robotSession.startLog();
      await robotSession.open();
      if (robotSession.window) registerBrowserIPC(robotSession.window);
      console.log(`[robot] \u5DF2\u52A0\u8F7D\u673A\u5668\u4EBA\u300C${robotSession.name}\u300D\uFF08${robotArg.file}\uFF09`);
    } catch (err) {
      import_electron4.dialog.showErrorBox("\u673A\u5668\u4EBA\u542F\u52A8\u5931\u8D25", String(err?.message || err));
      import_electron4.app.exit(1);
    }
    return;
  }
  createWindow();
  void syncExtensionRegistration();
});
import_electron4.app.on("before-quit", () => {
  schedulerManager.stop();
});
import_electron4.app.on("window-all-closed", () => {
  if (process.platform !== "darwin") import_electron4.app.quit();
});
import_electron4.app.on("activate", () => {
  if (import_electron4.BrowserWindow.getAllWindows().length === 0) createWindow();
});
import_electron4.ipcMain.handle("runner:source", (e) => {
  if (robotSession) return robotSession.payload();
  const info = schedulerManager.getRunInfo(e.sender.id);
  if (!info) return null;
  return { kind: "schedule", title: info.title, workflowJson: info.workflowJson, appVersion: import_electron4.app.getVersion() };
});
import_electron4.ipcMain.handle("runner:finished", (e, success, message) => {
  const text = String(message ?? "");
  if (robotSession) {
    robotSession.finish(!!success, text);
    return;
  }
  schedulerManager.finishRun(e.sender.id, !!success, text);
});
import_electron4.ipcMain.handle("runner:log", (e, line) => {
  const text = String(line ?? "");
  if (robotSession) {
    robotSession.appendLog(text);
    return;
  }
  schedulerManager.appendLog(e.sender.id, text);
});
import_electron4.ipcMain.handle("robot:export", async (_, opts) => {
  const name = safeRobotName(opts?.name);
  const exeDir = path8.dirname(import_electron4.app.getPath("exe"));
  if (!fs7.existsSync(path8.join(exeDir, "resources", "app.asar"))) {
    return { ok: false, error: "\u5F53\u524D\u4E0D\u662F\u6253\u5305\u7248\u7A0B\u5E8F\uFF08\u5F00\u53D1\u6A21\u5F0F\uFF09\uFF1A\u8BF7\u7528\u5B89\u88C5\u597D\u7684 Free-RPA.exe \u5BFC\u51FA" };
  }
  if (!opts?.workflow || !Array.isArray(opts.workflow.nodes)) {
    return { ok: false, error: "\u6D41\u7A0B\u662F\u7A7A\u7684\uFF1A\u5148\u62D6\u51E0\u4E2A\u7EC4\u4EF6\u518D\u5BFC\u51FA" };
  }
  let parentDir = opts.parentDir;
  if (!parentDir) {
    const picked = await import_electron4.dialog.showOpenDialog(mainWindow, {
      title: `\u9009\u62E9\u5BFC\u51FA\u4F4D\u7F6E\uFF08\u4F1A\u65B0\u5EFA\u6587\u4EF6\u5939\u300C${name}\u300D\uFF09`,
      buttonLabel: "\u5BFC\u51FA\u5230\u8FD9\u91CC",
      properties: ["openDirectory", "createDirectory"]
    });
    if (picked.canceled || !picked.filePaths?.[0]) return { ok: false, canceled: true };
    parentDir = picked.filePaths[0];
  }
  return buildPortableRobot({ srcDir: exeDir, parentDir, name, workflow: opts.workflow });
});
import_electron4.ipcMain.handle("system:notify", (_, opts) => {
  try {
    if (!import_electron4.Notification.isSupported()) return false;
    new import_electron4.Notification({ title: String(opts?.title || "Free-RPA"), body: String(opts?.message || "") }).show();
    return true;
  } catch {
    return false;
  }
});
import_electron4.ipcMain.handle("robot:reveal", (_, target) => {
  const p = String(target || "");
  if (!p) return false;
  try {
    if (fs7.existsSync(p) && fs7.statSync(p).isFile()) import_electron4.shell.showItemInFolder(p);
    else import_electron4.shell.openPath(p);
    return true;
  } catch {
    return false;
  }
});
import_electron4.ipcMain.handle("window-minimize", () => mainWindow?.minimize());
import_electron4.ipcMain.handle("window-maximize", () => {
  if (mainWindow?.isMaximized()) {
    mainWindow.unmaximize();
  } else {
    mainWindow?.maximize();
  }
});
import_electron4.ipcMain.handle("window-close", () => mainWindow?.close());
import_electron4.ipcMain.handle("dialog-open-file", async () => {
  const result = await import_electron4.dialog.showOpenDialog(mainWindow, {
    properties: ["openFile"],
    filters: [
      { name: "RPA Flow Files", extensions: ["rpa", "json"] }
    ]
  });
  return result;
});
import_electron4.ipcMain.handle("dialog-save-file", async (_, defaultName) => {
  const result = await import_electron4.dialog.showSaveDialog(mainWindow, {
    defaultPath: defaultName || "workflow.json",
    filters: [
      { name: "RPA Flow Files", extensions: ["rpa", "json"] }
    ]
  });
  return result;
});
import_electron4.ipcMain.handle("system:clipboard-read", () => import_electron4.clipboard.readText());
import_electron4.ipcMain.handle("system:clipboard-write", (_, text) => {
  try {
    import_electron4.clipboard.writeText(String(text ?? ""));
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
});
import_electron4.ipcMain.handle("system:run-command", async (_, command, workDir, timeoutSec) => {
  const cmd = String(command || "");
  if (!cmd.trim()) return { stdout: "", stderr: "\u547D\u4EE4\u4E3A\u7A7A", exitCode: -1 };
  const timeoutMs = Math.max(1, Number(timeoutSec) || 30) * 1e3;
  const cwd = workDir && fs7.existsSync(workDir) ? workDir : void 0;
  return await new Promise((resolve6) => {
    const { exec } = require("child_process");
    exec(cmd, { cwd, timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      resolve6({
        stdout: String(stdout ?? ""),
        stderr: String(stderr ?? "") || (err && !stdout ? String(err.message || "") : ""),
        exitCode: err ? typeof err.code === "number" ? err.code : 1 : 0
      });
    });
  });
});
import_electron4.ipcMain.handle("system:info", () => {
  let ip = "";
  try {
    for (const list of Object.values(os.networkInterfaces())) {
      for (const item of list || []) {
        if (!item.internal && item.family === "IPv4") {
          ip = item.address;
          break;
        }
      }
      if (ip) break;
    }
  } catch {
  }
  return {
    username: (() => {
      try {
        return os.userInfo().username;
      } catch {
        return "";
      }
    })(),
    hostname: os.hostname(),
    platform: os.platform() === "win32" ? "Windows" : os.platform(),
    release: os.release(),
    ip,
    cpus: os.cpus().length,
    totalMemoryGb: Math.round(os.totalmem() / 1024 / 1024 / 1024 * 10) / 10,
    tempDir: os.tmpdir()
  };
});
import_electron4.ipcMain.handle("dialog:message", async (_, opts) => {
  const raw = String(opts?.type || "info");
  const type = ["info", "warning", "error", "question"].includes(raw) ? raw : "info";
  await import_electron4.dialog.showMessageBox(mainWindow, {
    type,
    title: opts?.title || "\u63D0\u793A",
    message: opts?.message || "",
    buttons: ["\u786E\u5B9A"],
    noLink: true
  });
  return { success: true };
});
import_electron4.ipcMain.handle("dialog:confirm", async (_, opts) => {
  const res = await import_electron4.dialog.showMessageBox(mainWindow, {
    type: "question",
    title: opts?.title || "\u8BF7\u786E\u8BA4",
    message: opts?.message || "",
    buttons: ["\u786E\u5B9A", "\u53D6\u6D88"],
    defaultId: 0,
    cancelId: 1,
    noLink: true
  });
  return res.response === 0;
});
import_electron4.ipcMain.handle("dialog:select-path", async (_, opts) => {
  const mode = opts?.mode || "openFile";
  const title = opts?.title || "\u8BF7\u9009\u62E9";
  const defaultPath = opts?.defaultPath || void 0;
  const filters = Array.isArray(opts?.filters) && opts.filters.length ? opts.filters : void 0;
  if (mode === "openFolder") {
    const res2 = await import_electron4.dialog.showOpenDialog(mainWindow, { title, defaultPath, properties: ["openDirectory"] });
    return { canceled: res2.canceled, paths: res2.filePaths || [] };
  }
  if (mode === "saveFile") {
    const res2 = await import_electron4.dialog.showSaveDialog(mainWindow, { title, defaultPath, filters });
    return { canceled: res2.canceled, paths: res2.filePath ? [res2.filePath] : [] };
  }
  const res = await import_electron4.dialog.showOpenDialog(mainWindow, {
    title,
    defaultPath,
    filters,
    properties: mode === "openFiles" ? ["openFile", "multiSelections"] : ["openFile"]
  });
  return { canceled: res.canceled, paths: res.filePaths || [] };
});
import_electron4.ipcMain.handle("fs:exists", async (_, target) => {
  try {
    const st = await fs7.promises.stat(target);
    return { exists: true, isFile: st.isFile(), isDir: st.isDirectory(), size: st.size, mtime: st.mtime.toISOString() };
  } catch {
    return { exists: false, isFile: false, isDir: false, size: 0, mtime: "" };
  }
});
import_electron4.ipcMain.handle("fs:copy", async (_, source, target, overwrite = true) => {
  try {
    if (!fs7.existsSync(source)) return { success: false, error: `\u6E90\u4E0D\u5B58\u5728: ${source}` };
    if (fs7.existsSync(target) && !overwrite) return { success: false, error: `\u76EE\u6807\u5DF2\u5B58\u5728: ${target}` };
    await fs7.promises.mkdir(path8.dirname(target), { recursive: true });
    if (fs7.statSync(source).isDirectory()) await fs7.promises.cp(source, target, { recursive: true, force: !!overwrite });
    else await fs7.promises.copyFile(source, target);
    return { success: true, path: target };
  } catch (err) {
    return { success: false, error: err.message };
  }
});
import_electron4.ipcMain.handle("fs:move", async (_, source, target, overwrite = true) => {
  try {
    if (!fs7.existsSync(source)) return { success: false, error: `\u6E90\u4E0D\u5B58\u5728: ${source}` };
    if (fs7.existsSync(target)) {
      if (!overwrite) return { success: false, error: `\u76EE\u6807\u5DF2\u5B58\u5728: ${target}` };
      await fs7.promises.rm(target, { recursive: true, force: true });
    }
    await fs7.promises.mkdir(path8.dirname(target), { recursive: true });
    try {
      await fs7.promises.rename(source, target);
    } catch {
      if (fs7.statSync(source).isDirectory()) await fs7.promises.cp(source, target, { recursive: true, force: true });
      else await fs7.promises.copyFile(source, target);
      await fs7.promises.rm(source, { recursive: true, force: true });
    }
    return { success: true, path: target };
  } catch (err) {
    return { success: false, error: err.message };
  }
});
import_electron4.ipcMain.handle("fs:delete", async (_, target, useTrash = false) => {
  try {
    if (!fs7.existsSync(target)) return { success: false, error: `\u4E0D\u5B58\u5728: ${target}`, missing: true };
    const isDir = fs7.statSync(target).isDirectory();
    if (useTrash) {
      try {
        await import_electron4.shell.trashItem(target);
        return { success: true, isDir };
      } catch {
      }
    }
    await fs7.promises.rm(target, { recursive: true, force: true });
    return { success: true, isDir };
  } catch (err) {
    return { success: false, error: err.message };
  }
});
import_electron4.ipcMain.handle("fs:mkdir", async (_, dir, recursive = true) => {
  try {
    await fs7.promises.mkdir(dir, { recursive: !!recursive });
    return { success: true, path: dir };
  } catch (err) {
    if (err.code === "EEXIST") return { success: true, path: dir, existed: true };
    return { success: false, error: err.message };
  }
});
import_electron4.ipcMain.handle("fs:list", async (_, dir, opts) => {
  const matched = buildNameMatcher(opts?.filter);
  const files = [];
  const dirs = [];
  const walk = async (current, depth) => {
    let entries = [];
    try {
      entries = await fs7.promises.readdir(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = path8.join(current, e.name);
      if (e.isDirectory()) {
        dirs.push(full);
        if (opts?.recursive && depth < 12) await walk(full, depth + 1);
      } else if (matched(e.name)) {
        files.push(full);
      }
    }
  };
  if (!fs7.existsSync(dir)) return { success: false, files: [], dirs: [], error: `\u76EE\u5F55\u4E0D\u5B58\u5728: ${dir}` };
  await walk(dir, 0);
  return { success: true, files, dirs };
});
import_electron4.ipcMain.handle("fs:path", async (_, operation, path1, path22) => {
  const a = String(path1 ?? "");
  const b = String(path22 ?? "");
  try {
    switch (operation) {
      case "join":
        return { result: path8.join(a, b) };
      case "dirname":
        return { result: path8.dirname(a) };
      case "basename":
        return { result: path8.basename(a) };
      case "extname":
        return { result: path8.extname(a) };
      case "absolute":
        return { result: path8.resolve(a) };
      case "relative":
        return { result: path8.relative(a, b) };
      case "normalize":
        return { result: path8.normalize(a) };
      default:
        return { result: a, error: `\u672A\u77E5\u8DEF\u5F84\u64CD\u4F5C: ${operation}` };
    }
  } catch (err) {
    return { result: a, error: err.message };
  }
});
import_electron4.ipcMain.handle("file-read", async (_, filePath, encoding) => {
  const enc = String(encoding || "utf-8").toLowerCase();
  if (enc === "base64") return await fs7.promises.readFile(filePath, "base64");
  if (["gbk", "gb2312", "gb18030"].includes(enc)) {
    const buf = await fs7.promises.readFile(filePath);
    try {
      return new TextDecoder("gbk").decode(buf);
    } catch {
      return buf.toString("utf-8");
    }
  }
  return await fs7.promises.readFile(filePath, enc);
});
import_electron4.ipcMain.handle("file-write", async (_, filePath, content, opts) => {
  const encoding = String(opts?.encoding || "utf-8").toLowerCase();
  const flag = opts?.mode === "append" ? "a" : "w";
  await fs7.promises.mkdir(path8.dirname(filePath), { recursive: true }).catch(() => {
  });
  await fs7.promises.writeFile(filePath, content ?? "", { encoding, flag });
  return { success: true, bytes: Buffer.byteLength(content ?? "", encoding === "base64" ? "base64" : "utf-8") };
});
function runPowerShell(script) {
  return new Promise((resolve6, reject) => {
    (0, import_child_process.execFile)(
      systemExe("powershell.exe"),
      ["-NoProfile", "-NonInteractive", "-Command", script],
      (err, stdout) => err ? reject(err) : resolve6(stdout)
    );
  });
}
function registerProcessIPC() {
  import_electron4.ipcMain.handle("process:start", async (_, opts) => {
    const script = buildStartProcessScript({
      filePath: opts?.filePath,
      args: opts?.args,
      workDir: opts?.workDir,
      waitForExit: opts?.waitForExit === true,
      windowStyle: opts?.windowStyle
    });
    const out = await runPowerShell(script);
    const pid = /PID:(\d+)/.exec(String(out) || "");
    const exitCode = /EXIT:(-?\d+)/.exec(String(out) || "");
    return { success: true, pid: pid ? Number(pid[1]) : null, exitCode: exitCode ? Number(exitCode[1]) : void 0 };
  });
  import_electron4.ipcMain.handle("process:kill", async (_, target) => {
    const out = await runPowerShell(buildKillProcessScript(target));
    try {
      const r = JSON.parse(String(out).trim().split(/\r?\n/).filter(Boolean).pop() || "{}");
      return { success: Number(r.killed) > 0, killed: Number(r.killed) || 0, target };
    } catch {
      return { success: false, killed: 0, target };
    }
  });
  import_electron4.ipcMain.handle("process:list", async (_, nameFilter) => {
    const out = await runPowerShell(buildListProcessScript(nameFilter));
    try {
      let list = JSON.parse(String(out).trim());
      if (!Array.isArray(list)) list = [list];
      return { success: true, processes: list.filter((p) => p && p.ProcessName) };
    } catch {
      return { success: false, processes: [] };
    }
  });
}
function errorScreenshotDir() {
  return path8.join(import_electron4.app.getPath("userData"), "error-screenshots");
}
async function captureErrorScreenshot(nodeLabel) {
  try {
    const primary = import_electron4.screen.getPrimaryDisplay();
    const sources = await import_electron4.desktopCapturer.getSources({
      types: ["screen"],
      thumbnailSize: { width: primary.size.width, height: primary.size.height }
    });
    const src = sources.find((s) => s.display_id === String(primary.id)) || sources[0];
    if (!src || src.thumbnail.isEmpty()) return null;
    const dir = errorScreenshotDir();
    fs7.mkdirSync(dir, { recursive: true });
    const stamp = (/* @__PURE__ */ new Date()).toISOString().replace(/[:.]/g, "-").replace("T", "_").slice(0, 19);
    const safeLabel = String(nodeLabel || "\u8282\u70B9").replace(/[\\/:*?"<>|\s]+/g, "_").slice(0, 40);
    const file = path8.join(dir, `err_${stamp}_${safeLabel}.png`);
    fs7.writeFileSync(file, src.thumbnail.toPNG());
    return file;
  } catch {
    return null;
  }
}
import_electron4.ipcMain.handle("flow:error-screenshot", async (_, nodeLabel) => captureErrorScreenshot(nodeLabel || ""));
import_electron4.ipcMain.handle("flow:open-error-screenshots", () => {
  try {
    fs7.mkdirSync(errorScreenshotDir(), { recursive: true });
    import_electron4.shell.openPath(errorScreenshotDir());
  } catch {
  }
  return { success: true };
});
function escapeSendKeys(text) {
  return String(text ?? "").replace(/([+^%~(){}[\]])/g, "{$1}").replace(/'/g, "''");
}
function hotkeyToSendKeys(keys) {
  let mods = "";
  let key = "";
  for (const part of String(keys || "").split("+")) {
    const p = part.trim().toLowerCase();
    if (p === "ctrl" || p === "control") mods += "^";
    else if (p === "alt") mods += "%";
    else if (p === "shift") mods += "+";
    else if (p === "win" || p === "meta" || p === "cmd") {
    } else key = p;
  }
  if (!key) return mods;
  const named = {
    enter: "{ENTER}",
    tab: "{TAB}",
    esc: "{ESC}",
    escape: "{ESC}",
    backspace: "{BS}",
    delete: "{DEL}",
    del: "{DEL}",
    insert: "{INS}",
    ins: "{INS}",
    home: "{HOME}",
    end: "{END}",
    pageup: "{PGUP}",
    pagedown: "{PGDN}",
    up: "{UP}",
    down: "{DOWN}",
    left: "{LEFT}",
    right: "{RIGHT}",
    space: " "
  };
  if (named[key]) return mods + named[key];
  if (/^f([1-9]|1[0-2])$/.test(key)) return mods + "{" + key.toUpperCase() + "}";
  return mods + key.toUpperCase();
}
async function getCursorPos() {
  try {
    const out = await runPowerShell(buildCursorPosScript());
    const [x, y] = String(out).trim().split(",").map(Number);
    if (Number.isFinite(x) && Number.isFinite(y)) return { x, y };
  } catch {
  }
  return null;
}
import_electron4.ipcMain.handle("desktop:click", async (_, opts) => {
  const from = Number(opts?.duration) > 0 ? await getCursorPos() : null;
  await runPowerShell(buildClickScript({ ...opts, from }));
  return { success: true };
});
import_electron4.ipcMain.handle("desktop:scroll", async (_, opts) => {
  await runPowerShell(buildScrollScript(opts || {}));
  return { success: true };
});
import_electron4.ipcMain.handle("desktop:window", async (_, opts) => {
  const action = String(opts?.action || "maximize").toLowerCase();
  const title = String(opts?.title || "").trim();
  if (!title) {
    if (!mainWindow || mainWindow.isDestroyed()) return { success: false, error: "\u4E3B\u7A97\u53E3\u4E0D\u53EF\u7528" };
    if (action === "minimize") mainWindow.minimize();
    else if (action === "maximize") mainWindow.maximize();
    else if (action === "restore") {
      if (mainWindow.isMaximized()) mainWindow.unmaximize();
      mainWindow.show();
    } else if (action === "close") mainWindow.close();
    else if (action === "activate") {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
    return { success: true, target: "\u672C\u5E94\u7528\u7A97\u53E3" };
  }
  try {
    const out = await runPowerShell(buildWindowScript(action, title));
    const parsed = parseWindowResult(out);
    if (parsed.error === "not-found") return { success: false, error: `\u672A\u627E\u5230\u6807\u9898\u5305\u542B\u300C${title}\u300D\u7684\u7A97\u53E3` };
    if (parsed.error) return { success: false, error: `\u7A97\u53E3\u64CD\u4F5C\u5931\u8D25: ${action}` };
    return { success: true, target: title };
  } catch (err) {
    return { success: false, error: `\u7A97\u53E3\u64CD\u4F5C\u5931\u8D25: ${err.message}` };
  }
});
import_electron4.ipcMain.handle("desktop:keys", async (_, text) => {
  const escaped = escapeSendKeys(text);
  const script = `$s = New-Object -ComObject WScript.Shell; $s.SendKeys('${escaped}')`;
  await runPowerShell(script);
  return { success: true };
});
import_electron4.ipcMain.handle("desktop:hotkey", async (_, keys) => {
  const combo = hotkeyToSendKeys(keys);
  if (!combo) return { success: false, error: "\u65E0\u6CD5\u8BC6\u522B\u7684\u5FEB\u6377\u952E: " + keys };
  const script = `$s = New-Object -ComObject WScript.Shell; $s.SendKeys('${combo.replace(/'/g, "''")}')`;
  await runPowerShell(script);
  return { success: true };
});
import_electron4.ipcMain.handle("desktop:screenshot", async () => {
  const primary = import_electron4.screen.getPrimaryDisplay();
  const sources = await import_electron4.desktopCapturer.getSources({
    types: ["screen"],
    thumbnailSize: { width: primary.size.width, height: primary.size.height }
  });
  const src = sources.find((s) => s.display_id === String(primary.id)) || sources[0];
  if (!src) return { success: false };
  return { success: true, dataUrl: `data:image/png;base64,${src.thumbnail.toPNG().toString("base64")}` };
});
import_electron4.ipcMain.handle("workflow-run", async (_, workflowData) => {
  console.log("Running workflow:", workflowData.name);
  return { success: true, message: "Workflow execution started" };
});
import_electron4.ipcMain.handle("workflow-stop", async () => {
  return { success: true, message: "Workflow stopped" };
});
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  captureErrorScreenshot,
  errorScreenshotDir
});
