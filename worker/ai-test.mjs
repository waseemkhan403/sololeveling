// AI tests ("The System"): Claude writes the questions and grades the written answers.
// Shared by worker/index.js (live site) and server.js (local test server).
//
//   POST /api/test/new    <- { kind, exam, subject, items: [text], avoid: [question text] }
//                         -> { questions: [ {type:"mcq", q, options[4], answer, explain} | {type:"short", q, keyPoints[]} ] }
//   POST /api/test/grade  <- { exam, subject, items: [ {q, keyPoints[], answer} ] }   (written answers only; MCQs are marked in the browser)
//                         -> { results: [ {score 0-10, feedback} ] }
//
// exam "prelims": kind "sub" (finish a subtopic) and "rev" (revise one): 3 MCQ + 2 short
//                 "cp" (checkpoint): 6 MCQ + 4 short       "boss": 9 MCQ + 6 short, harder
// exam "mains" (Mains GS/Essay/English and Anthropology): descriptive answers only, no word limit,
//                 modelled on the last 10 years of Mains PYQs. sub/rev: 2, cp: 3, boss: 5
//
// Model: Claude Haiku 5.5 (the user's choice, to make the $4.99 credit last). The API key is the Worker
// secret ANTHROPIC_API_KEY and never reaches the browser. With AI_MOCK=1 (or, locally, no key at all) the
// endpoints return fake questions so the flow can be tested without spending anything.
import Anthropic from "@anthropic-ai/sdk";

const MODEL = "claude-haiku-5-5";
export const TEST_SIZE = {
  prelims: { sub: [3, 2], rev: [3, 2], cp: [6, 4], boss: [9, 6] }, // [MCQs, written answers]
  mains: { sub: [0, 2], rev: [0, 2], cp: [0, 3], boss: [0, 5] },
};
const examOf = (body) => (body?.exam === "mains" ? "mains" : "prelims");
const MAX_ITEMS_CHARS = 14000; // caps what one request can send to the model
const MAX_ANSWER_CHARS = { prelims: 4000, mains: 12000 };

const QUESTIONS_SCHEMA = {
  type: "object",
  properties: {
    mcq: {
      type: "array",
      items: {
        type: "object",
        properties: {
          q: { type: "string" },
          options: { type: "array", items: { type: "string" } },
          answer: { type: "integer" },
          explain: { type: "string" },
        },
        required: ["q", "options", "answer", "explain"],
        additionalProperties: false,
      },
    },
    short: {
      type: "array",
      items: {
        type: "object",
        properties: {
          q: { type: "string" },
          keyPoints: { type: "array", items: { type: "string" } },
        },
        required: ["q", "keyPoints"],
        additionalProperties: false,
      },
    },
  },
  required: ["mcq", "short"],
  additionalProperties: false,
};

const GRADES_SCHEMA = {
  type: "object",
  properties: {
    results: {
      type: "array",
      items: {
        type: "object",
        properties: { score: { type: "integer" }, feedback: { type: "string" } },
        required: ["score", "feedback"],
        additionalProperties: false,
      },
    },
  },
  required: ["results"],
  additionalProperties: false,
};

const GEN_SYSTEM = `You are the examiner inside a study app for a UPSC Civil Services (CSE) aspirant. She is preparing for Prelims next; her optional subject is Anthropology.
You write short tests on a piece of the official UPSC syllabus she has just studied.

Rules:
- Every question must test the syllabus text you are given, at the depth UPSC actually asks. Prelims-style MCQs for Prelims subjects; for Mains subjects the MCQs still check core facts and concepts.
- MCQs: exactly 4 options, one clearly correct answer. "answer" is the 0-based index of the correct option. Use UPSC patterns where they fit (statement-based "Which of the statements given above is/are correct?", match the pairs, assertion-reason), but keep each question self-contained. "explain" is 1-3 sentences saying why the answer is right and, briefly, why a tempting wrong option is wrong.
- Short-answer questions: answerable in 2-5 sentences. "keyPoints" lists 3-5 points a good answer should cover; these are the grading rubric.
- Only use facts you are confident about. Avoid questions that depend on events after your knowledge, exact recent statistics, or anything disputed.
- Write in clear Indian English. No markdown in the text.`;

const GEN_SYSTEM_MAINS = `You are the examiner inside a study app for a UPSC Civil Services (CSE) aspirant. Her optional subject is Anthropology.
You write descriptive (Mains-style) questions on a piece of the official UPSC syllabus she has just studied.

Rules:
- Every question must test the syllabus text you are given.
- Take reference from UPSC Civil Services Mains previous year questions (PYQs) of the last 10 years for this paper: follow how UPSC frames questions on this part of the syllabus, its directive words (discuss, critically examine, analyse, comment, elucidate, explain) and its recurring themes. You may adapt a PYQ theme, but never claim a question is an actual PYQ or give a year.
- No word limit: do not mention word counts or marks in the question.
- "keyPoints" lists 4-6 points a strong answer should cover (content, examples, analysis, a balanced conclusion); these are the grading rubric.
- Only use facts you are confident about. Avoid questions that depend on events after your knowledge or on exact recent statistics.
- Write in clear Indian English. No markdown in the text.`;

const GRADE_SYSTEM_MAINS = `You grade descriptive UPSC Civil Services Mains answers for an aspirant in a study app. There is no word limit.
For each answer give an integer score from 0 to 10 and 2-4 sentences of feedback addressed to her ("you").
- Judge it the way a UPSC Mains examiner would: relevance to the directive word, coverage of the key points, accuracy, examples, analysis, and structure (introduction, body, conclusion). Use the key points as the rubric.
- A good, accurate answer that covers most key points with sound structure deserves 7-10. Do not reward length for its own sake.
- Factual errors cost marks. A blank or off-topic answer scores 0.
- Feedback: say what was good, then the most important things to add or fix. Be encouraging but honest.
- Return one result per answer, in the same order.`;

const GRADE_SYSTEM = `You grade short written answers for a UPSC Civil Services aspirant in a study app.
For each answer give an integer score from 0 to 10 and 1-3 sentences of feedback addressed to her ("you").
- Judge it as a short answer (2-5 sentences expected), not a full Mains essay. Use the key points as the rubric: covering most of them correctly with no major errors deserves 8-10.
- Factual errors cost marks. A blank or off-topic answer scores 0.
- Feedback: say what was good, then the most important thing missing or wrong. Be encouraging but honest.
- Return one result per answer, in the same order.`;

const clip = (s, n) => String(s ?? "").slice(0, n);

function itemsText(items) {
  let out = "", used = 0;
  for (const it of items || []) {
    const line = `- ${clip(it, 2000)}\n`;
    if (used + line.length > MAX_ITEMS_CHARS) break;
    out += line; used += line.length;
  }
  return out;
}

// Move each MCQ's correct answer to a random position (models tend to favour one slot).
function shuffleOptions(m) {
  const order = [0, 1, 2, 3].sort(() => Math.random() - 0.5);
  return { ...m, options: order.map((i) => m.options[i]), answer: order.indexOf(m.answer) };
}

async function callJson(env, system, user, schema, maxTokens) {
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 2, timeout: 90_000 });
  const res = await client.messages.create({
    model: MODEL,
    max_tokens: maxTokens,
    output_config: { effort: "low", format: { type: "json_schema", schema } },
    system,
    messages: [{ role: "user", content: user }],
  });
  if (res.stop_reason === "refusal") throw new Error("the model declined this request");
  if (res.stop_reason === "max_tokens") throw new Error("the reply was cut off");
  const text = res.content.find((b) => b.type === "text")?.text;
  if (!text) throw new Error("empty reply");
  return JSON.parse(text);
}

async function newTest(env, body) {
  const exam = examOf(body);
  const kind = TEST_SIZE[exam][body?.kind] ? body.kind : "sub";
  const [nMcq, nShort] = TEST_SIZE[exam][kind];
  const items = itemsText(body?.items);
  if (!items) return { status: 400, body: { error: "nothing to test" } };
  if (isMock(env)) return { status: 200, body: { questions: mockQuestions(exam, kind, body.items), mock: true } };

  const scope = {
    sub: "She has just finished studying this subtopic. Test only this subtopic.",
    rev: "She is revising this subtopic she studied earlier. Test only this subtopic, mixing core ideas with details that are easy to forget.",
    cp: "This is a checkpoint test covering all the topics below. Spread the questions across them.",
    boss: exam === "mains"
      ? "This is the final boss test for the whole paper. Spread the questions across all the topics below and make them harder than usual: questions that link several topics and need analysis."
      : "This is the final boss test for the whole subject. Spread the questions across all the topics below and make them harder than usual: combine ideas, use tricky statement-based MCQs.",
  }[kind];
  const avoid = (body?.avoid || []).slice(0, 30).map((q) => `- ${clip(q, 300)}`).join("\n");
  const ask = exam === "mains"
    ? `Write exactly ${nShort} descriptive Mains questions (put them in "short"; leave "mcq" empty).`
    : `Write exactly ${nMcq} MCQs and exactly ${nShort} short-answer questions.`;
  const user = `Subject: ${clip(body?.subject, 400)}
${scope}

Official syllabus text:
${items}
${ask}${avoid ? `\n\nShe has already seen these questions. Ask different ones:\n${avoid}` : ""}`;

  const out = await callJson(env, exam === "mains" ? GEN_SYSTEM_MAINS : GEN_SYSTEM, user, QUESTIONS_SCHEMA, 6000 + 900 * (nMcq + nShort));
  const mcq = (out.mcq || []).filter((m) => m.options?.length === 4 && m.answer >= 0 && m.answer < 4).slice(0, nMcq).map(shuffleOptions);
  const short = (out.short || []).filter((s) => s.q).slice(0, nShort);
  if (mcq.length < nMcq || short.length < nShort) throw new Error("the model returned too few questions");
  return {
    status: 200,
    body: { questions: [...mcq.map((m) => ({ type: "mcq", ...m })), ...short.map((s) => ({ type: "short", ...s }))] },
  };
}

async function grade(env, body) {
  const items = (body?.items || []).slice(0, 10);
  if (!items.length) return { status: 400, body: { error: "nothing to grade" } };
  if (isMock(env)) return { status: 200, body: { results: items.map(mockGrade), mock: true } };

  const exam = examOf(body);
  const user = `Subject: ${clip(body?.subject, 400)}

${items.map((it, i) => `Question ${i + 1}: ${clip(it.q, 1500)}
Key points: ${(it.keyPoints || []).map((k) => clip(k, 400)).join("; ")}
Her answer: ${clip(it.answer, MAX_ANSWER_CHARS[exam]).trim() || "(blank)"}`).join("\n\n")}`;
  const out = await callJson(env, exam === "mains" ? GRADE_SYSTEM_MAINS : GRADE_SYSTEM, user, GRADES_SCHEMA, 4000 + 500 * items.length);
  const results = items.map((it, i) => {
    const r = out.results?.[i];
    if (!r) throw new Error("the model skipped an answer");
    return { score: Math.max(0, Math.min(10, Math.round(r.score))), feedback: r.feedback };
  });
  return { status: 200, body: { results } };
}

/* ---------------- mock mode (no API spend) ---------------- */
const isMock = (env) => env.AI_MOCK === "1" || env.AI_MOCK === "true";
function mockQuestions(exam, kind, items) {
  const [nMcq, nShort] = TEST_SIZE[exam][kind];
  const topic = (i) => clip(items[i % items.length], 60);
  const mcq = Array.from({ length: nMcq }, (_, i) => shuffleOptions({
    type: "mcq",
    q: `[Mock ${i + 1}] Which option is correct about "${topic(i)}"? (Pick "Correct answer".)`,
    options: ["Correct answer", "Wrong answer A", "Wrong answer B", "Wrong answer C"],
    answer: 0,
    explain: "Mock explanation: the correct option is the one labelled Correct answer.",
  }));
  const short = Array.from({ length: nShort }, (_, i) => ({
    type: "short",
    q: `[Mock ${nMcq + i + 1}] Briefly explain "${topic(i)}". (Mock grading: 25 words or more = full marks.)`,
    keyPoints: ["Mock key point one", "Mock key point two", "Mock key point three"],
  }));
  return [...mcq, ...short];
}
function mockGrade(it) {
  const words = String(it.answer || "").trim().split(/\s+/).filter(Boolean).length;
  const score = Math.min(10, Math.round((words / 25) * 10));
  return { score, feedback: `Mock feedback: ${words} words, so ${score}/10.` };
}

/* ---------------- entry point ---------------- */
// Returns { status, body }. Errors become 502 with a short reason the app can show.
export async function handleTest(path, body, env) {
  if (!env.ANTHROPIC_API_KEY && !isMock(env)) return { status: 501, body: { error: "AI tests aren't set up yet (no ANTHROPIC_API_KEY)" } };
  try {
    if (path === "new") return await newTest(env, body);
    if (path === "grade") return await grade(env, body);
    return { status: 404, body: { error: "not found" } };
  } catch (e) {
    let reason = e?.message || "unknown error";
    if (e instanceof Anthropic.AuthenticationError) reason = "the API key was rejected";
    else if (e instanceof Anthropic.RateLimitError) reason = "too many requests, try again in a minute";
    else if (e instanceof Anthropic.BadRequestError && /credit/i.test(e.message)) reason = "the API credit has run out";
    else if (e instanceof Anthropic.APIConnectionError) reason = "couldn't reach Anthropic";
    else if (e instanceof Anthropic.APIError) reason = `Anthropic error ${e.status ?? ""}`.trim();
    console.error("AI test failed:", e);
    return { status: 502, body: { error: reason } };
  }
}
