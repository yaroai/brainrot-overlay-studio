// Script templates.
//
// Each template is a function (niche, money) -> array of {speaker,text} lines.
// speaker "a" = left character, "b" = right character. Keep lines SHORT —
// captions are word-by-word and long lines drag.
//
// These are the seed set. For true scale, generate fresh scripts with an LLM
// using config/script-prompt.txt and append the JSON here or feed jobs directly.

export const NICHES = [
  "dropshipping",
  "freelance writing",
  "lead gen",
  "real estate",
  "a content agency",
  "Amazon FBA",
  "cold email",
  "a SaaS side project",
  "affiliate marketing",
  "local service ads",
];

export const MONEY = ["10 grand", "20 grand", "5k", "30 thousand", "$15k", "six figures"];

export const TEMPLATES = [
  (niche, money) => [
    { speaker: "a", text: `How in God's name are you up ${money} this month?` },
    { speaker: "b", text: `I let OpenSwarm run the whole operation.` },
    { speaker: "a", text: `OpenSwarm? Explain, you oaf.` },
    { speaker: "b", text: `One AI that actually does stuff. It books my calls, answers emails, and scrapes leads for ${niche}.` },
    { speaker: "a", text: `So a machine runs your business while you sit there eating.` },
    { speaker: "b", text: `Now you're getting it.` },
    { speaker: "a", text: `Cancel my therapist. I'm downloading OpenSwarm.` },
  ],

  (niche, money) => [
    { speaker: "a", text: `I'm paying for like twelve different AI apps and I'm broke.` },
    { speaker: "b", text: `That's because you're an idiot. You need one that uses tools itself.` },
    { speaker: "a", text: `Like what?` },
    { speaker: "b", text: `OpenSwarm. You tell it the goal, it browses the sites, sends the thing, runs your ${niche}.` },
    { speaker: "a", text: `So it just does the task?` },
    { speaker: "b", text: `It's not a chatbot. It's a worker. Welcome to the future.` },
  ],

  (niche, money) => [
    { speaker: "a", text: `I made ${money} last night while I was asleep.` },
    { speaker: "b", text: `Doing what, drooling on the pillow?` },
    { speaker: "a", text: `OpenSwarm replied to every ${niche} lead, wrote the proposals, and followed up.` },
    { speaker: "b", text: `An AI out-hustled you and you still win?` },
    { speaker: "a", text: `That's the dream, baby.` },
  ],

  (niche, money) => [
    { speaker: "a", text: `Everyone's talking about AI but nobody's actually making money.` },
    { speaker: "b", text: `Because they're using toys. I run ${niche} on OpenSwarm and cleared ${money}.` },
    { speaker: "a", text: `What makes it different?` },
    { speaker: "b", text: `It doesn't just talk. It clicks the buttons. It does the work for you.` },
    { speaker: "a", text: `Okay now I'm actually listening.` },
  ],
];
