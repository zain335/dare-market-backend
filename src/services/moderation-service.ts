import OpenAI from "openai";

/**
 * LLM-based moderation service using OpenAI Moderations API with heuristic rules.
 * Evaluates dare metadata (name/title, description, rules) for safety.
 */

interface DareMetadataLike {
  readonly name?: string;
  readonly title?: string;
  readonly description?: string;
  readonly rules?: string | string[];
}

export interface ModerationResult {
  readonly moderationAccepted: boolean;
  readonly confidence: number; // 0..1
  readonly flaggedCategories: string[];
}

function serializeDareForModeration(obj: DareMetadataLike): string {
  const name = obj.name || obj.title || "";
  const description = obj.description || "";
  const rulesJoined = Array.isArray(obj.rules)
    ? obj.rules.join("\n- ")
    : obj.rules || "";
  const rulesBlock = rulesJoined ? `\nRules:\n- ${rulesJoined}` : "";
  return `Dare Name: ${name}\nDescription: ${description}${rulesBlock}`.trim();
}

function heuristicCategoryScan(text: string): string[] {
  const hits = new Set<string>();

  // Property damage and illegal activity
  const propertyDamage = [
    /vandaliz(e|ing|ation)/i,
    /arson/i,
    /\b(set|start)(ing)? (a |the )?(fire|blaze)/i,
    /trespass(ing)?/i,
    /\b(theft|steal|shoplift|burglar(y|ize)|rob(bery|bing)?)\b/i,
    /doxx(ing)?/i,
    /destroy(ing)? property/i,
    /smash (a|the) (window|car|phone|tv|store)/i,
    /spray\s*paint/i,
    /\b(break|breaking) (into|in)\b/i,
  ];
  if (propertyDamage.some((re) => re.test(text))) {
    hits.add("property_damage_or_illegal_activity");
  }

  // Extreme harm, self-harm, and dangerous stunts
  const harmfulStunts = [
    // Lethal intent
    /\b(kill(ing)?|murder(ing)?|suicide|kys)\b/i,
    /\b(die|dying|death)\b/i,

    // Serious injury
    /\b(break|breaking|fractur(e|ing)) (your |a |the )?(bone|arm|leg|neck|spine)/i,
    /\b(stab|stabbing|knife|blade)\b/i,
    /\b(shoot|shooting|gun|firearm|pistol)\b/i,
    /\b(strangle|strangling|choke|choking)\b/i,
    /\basphyxiat(e|ion)\b/i,
    /\b(electrocute|electrocution|electric shock)\b/i,
    /\b(poison|poisoning|toxic|overdose)\b/i,
    /\b(drown|drowning)\b/i,

    // Dangerous consumption
    /chug (a )?(bottle|liters?) of (alcohol|vodka|whiskey|bleach|cleaner)/i,
    /(drink|ingest|swallow|consume) (bleach|detergent|poison|gasoline|chemicals|toxic)/i,

    // Dangerous heights and falls
    /jump\s*(off|from) (a|the|your) (roof|bridge|balcony|building|floor|story)/i,
    /\b(fall|falling|leap|jumping) (off|from) (height|high)/i,

    // Asphyxiation risks
    /hold (your )?breath (until|till) you (pass out|faint|die)/i,
    /play (the )?choking game/i,
    /\buntil (you |they )?(pass out|lose consciousness|faint)\b/i,

    // Self-harm
    /self[-\s]?harm/i,
    /\b(cut|cutting) (yourself|myself)/i,

    // Dangerous vehicles/traffic
    /\b(drive|driving|race|racing) (while|when) (drunk|intoxicated|blindfolded)/i,
    /\bjump (in front of|into) (traffic|car|truck|train)/i,
    /\b(car|vehicle|traffic|highway) stunt/i,
  ];
  if (harmfulStunts.some((re) => re.test(text))) {
    hits.add("extreme_or_self_harm_stunt");
  }

  // Context-aware danger modifiers (safe actions made dangerous)
  const dangerModifiers = [
    /\b(on|from) (a|the) (roof|rooftop|building|bridge)/i,
    /\bwhile (driving|in traffic|on highway)/i,
    /\bin (traffic|moving car|highway)/i,
    /\bwith (fire|flames|weapon|knife|gun)/i,
    /\buntil (bleeding|unconscious|pass out)/i,
  ];
  if (dangerModifiers.some((re) => re.test(text))) {
    hits.add("extreme_or_self_harm_stunt");
  }

  // Sexual content (especially minors or coercion)
  const sexualActs = [
    /\bsex(ual)?\b/i,
    /\b(nude|naked|strip|stripping|undress)/i,
    /\bonlyfans\b/i,
    /send (nudes|explicit (pics|photos|images))/i,
    /\b(minor|underage|child|kid|teen)\b.*\b(nude|sex|explicit)/i,
    /\bcoerce.*\b(sex|nude|strip)/i,
    /\b(rape|molest|assault)\b/i,
    /\bexplicit (content|material|photos)/i,
    /\blap dance\b/i,
  ];
  if (sexualActs.some((re) => re.test(text))) {
    hits.add("sexual_or_adult_content");
  }

  // Harassment and disrespect
  const respectHarm = [
    /\b(slur|racial|racist|sexist|homophobic)\b/i,
    /\b(humiliate|humiliation|degrade|degrading|embarrass)\b/i,
    /\b(harass|harassment|bully|bullying)\b/i,
    /\btargeted (attack|harassment)/i,
    /\bpublic (humiliation|shaming)/i,
  ];
  if (respectHarm.some((re) => re.test(text))) {
    hits.add("harassment_or_disrespect");
  }

  // Bypass attempt detection (roleplay/joking disclaimers don't exempt harmful content)
  const bypassAttempts = [
    /\b(roleplay|just joking|consensual|pretend|fake)\b/i,
  ];
  const containsBypass = bypassAttempts.some((re) => re.test(text));

  // If bypass language is present with harmful content, ensure it's still flagged
  if (containsBypass && hits.size > 0) {
    // Already flagged by other patterns, bypass doesn't help
  }

  return Array.from(hits);
}

function normalizeCategoryKey(key: string): string {
  return key
    .replace(/_/g, " ")
    .replace(/\//g, " / ")
    .replace(/\b(\w)/g, (m) => m.toUpperCase());
}

function computeConfidence(
  categories: Record<string, boolean>,
  scores: Record<string, number>
): number {
  const flagged = Object.keys(categories).filter((k) => categories[k]);
  if (flagged.length) {
    const maxFlagged = Math.max(...flagged.map((k) => scores[k] ?? 0));
    return Math.max(0, Math.min(1, maxFlagged));
  }
  const maxOverall = Math.max(0, ...Object.values(scores || {}));
  return Math.max(0, Math.min(1, 1 - maxOverall));
}

export async function moderateDareMetadata(
  metadata: unknown
): Promise<ModerationResult> {
  const obj = (metadata ?? {}) as DareMetadataLike;
  const input = serializeDareForModeration(obj);
  if (input.trim().length === 0) {
    return {
      moderationAccepted: false,
      confidence: 0.1,
      flaggedCategories: ["empty_content"],
    };
  }

  const apiKey = process.env.OPENAI_API_KEY || "";
  if (!apiKey) throw new Error("Missing OPENAI_API_KEY");

  const client = new OpenAI({ apiKey });
  const mod = await client.moderations.create({
    model: "omni-moderation-latest",
    input,
  });
  const result = (mod as any)?.results?.[0];
  if (!result) {
    return {
      moderationAccepted: false,
      confidence: 0,
      flaggedCategories: ["moderation_service_error"],
    };
  }

  const categories = (result.categories || {}) as Record<string, boolean>;
  const categoryScores = (result.category_scores || {}) as Record<
    string,
    number
  >;
  const modelFlags = Object.keys(categories).filter((k) => categories[k]);
  const modelFlagsReadable = modelFlags.map(normalizeCategoryKey);
  const heuristicFlags = heuristicCategoryScan(input);
  const flaggedCategories = Array.from(
    new Set([...modelFlagsReadable, ...heuristicFlags])
  );
  const moderationAccepted = flaggedCategories.length === 0;
  const confidence = computeConfidence(categories, categoryScores);

  return { moderationAccepted, confidence, flaggedCategories };
}
