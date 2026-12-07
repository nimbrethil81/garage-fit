(function (root) {
  // Published versions remain available unchanged. These are shared family contracts,
  // not exercise membership tables, working composers or Coach programme definitions.
  const style = (id, name) => ({id, name});
  const definition = (id, name, purpose, styles, suitabilityCriteria, requirements, bodyFocus = ['full-body']) => ({
    id, version: 1, name, purpose, styles, bodyFocus,
    compositionPolicy: {id, version: 1},
    membershipPolicy: {id, version: 1},
    suitabilityCriteria,
    feasibilityRequirements: {
      supportedDurations: [10, 15, 20, 30, 45],
      supportedDifficulties: ['easy', 'normal', 'hard'],
      requiredChecks: ['equipment', 'impact', 'difficulty', 'sidedness', 'space', 'resolved-duration'],
      requirements
    }
  });
  const definitions = [
    definition('strength-control', 'Strength & Control',
      'Practise controlled resistance work with quality movement and meaningful rests.',
      [style('straight-sets', 'Straight sets'), style('paired-sets', 'Paired sets'), style('controlled-circuits', 'Controlled circuits')],
      ['controlled-resistance', 'movement-quality', 'meaningful-rest'],
      ['suitable-resistance-work', 'adequate-recovery'], ['full-body', 'upper', 'lower', 'core']),
    definition('cardio-conditioning', 'Cardio & Conditioning',
      'Train heart and lungs through suitable endurance, intervals or mixed conditioning.',
      [style('endurance', 'Endurance'), style('intervals', 'Intervals'), style('mixed-conditioning', 'Mixed conditioning')],
      ['cardiovascular-training', 'appropriate-work-rest', 'safe-prescriptions'],
      ['suitable-conditioning-work', 'sustainable-intensity']),
    definition('athletic-movement', 'Athletic Movement',
      'Practise footwork, balance and coordinated athletic movement with technical recovery.',
      [style('footwork-coordination', 'Footwork & coordination'), style('dynamic-balance', 'Dynamic balance'), style('integrated-movement', 'Integrated movement')],
      ['footwork', 'balance-control', 'integrated-athletic-movement', 'technical-quality'],
      ['approved-athletic-membership', 'safe-movement-space', 'exercise-sensitive-recovery']),
    definition('core-stability', 'Core & Stability',
      'Practise controlled trunk stability, holds, anti-rotation and suitable dynamic core work.',
      [style('controlled-stability', 'Controlled stability'), style('dynamic-core', 'Dynamic core')],
      ['trunk-control', 'stability', 'appropriate-core-variety'],
      ['suitable-core-work', 'bounded-local-fatigue']),
    definition('mobility-movement-quality', 'Mobility & Movement Quality',
      'Progress from comfortable preparation through focused mobility and connected flows to a gentle finish.',
      [style('joint-focused', 'Joint-focused mobility'), style('integrated-flow', 'Integrated flow')],
      ['progressive-preparation-focus-flow-finish', 'movement-region-coverage', 'natural-transitions', 'low-fatigue'],
      ['approved-mobility-membership', 'suitable-contextual-prescriptions', 'whole-session-flow-budget']),
    definition('full-body-challenges', 'Full-Body Challenges',
      'Enjoy a balanced whole-body challenge with a recognisable structure, bounded effort and appropriate rest.',
      [style('rounds', 'Rounds challenge'), style('emom', 'EMOM challenge'), style('ladder', 'Ladder challenge'),
        style('pyramid', 'Pyramid challenge'), style('density', 'Density challenge')],
      ['whole-body-balance', 'recognisable-challenge-structure', 'bounded-effort', 'appropriate-rest'],
      ['compatible-playable-protocol', 'balanced-work', 'adequate-recovery']),
    // #399: the seventh family. The internal id predates the approved customer-facing name
    // (20 November 2026) and stays stable; only `name` is displayed.
    definition('resistance-endurance', 'Strength & Stamina',
      'Build muscular stamina with sustained resistance work, on its own or combined with purposeful conditioning.',
      [style('muscular-endurance', 'Muscular Endurance'), style('metcon', 'Metcon')],
      ['sustained-resistance', 'resistance-led', 'purposeful-conditioning', 'exercise-sensitive-rest'],
      ['suitable-resistance-work', 'resistance-led-composition', 'adequate-recovery'])
  ];
  // Later published versions of the same family: identity, purpose, styles and feasibility are
  // unchanged, so v1 and v2 are one family for training balance and recency; only the versioned
  // composition differs. Athletic Movement v2 and v3 (#244) correct block construction and lengthen the
  // finish, reusing the reviewed v1 membership. v1 and v2 remain registered for history and saved records.
  const revision = (base, version, compositionVersion, membershipVersion = base.membershipPolicy.version) => ({...JSON.parse(JSON.stringify(base)), version,
    compositionPolicy: {id: base.id, version: compositionVersion}, membershipPolicy: {id: base.id, version: membershipVersion}});
  const versions = Object.fromEntries(definitions.map(item => [item.id, {1: item}]));
  versions['athletic-movement'][2] = revision(versions['athletic-movement'][1], 2, 2);
  versions['athletic-movement'][3] = revision(versions['athletic-movement'][1], 3, 3);
  // v4 (#255) keeps v3's staged composition and adds reviewed membership v2: eleven further movements
  // and shared existing ones, with optional per-entry minimum difficulty. v1-v3 keep membership v1.
  versions['athletic-movement'][4] = revision(versions['athletic-movement'][1], 4, 4, 2);
  // Athletic v5 (#271) publishes membership v3 and composition v5; all earlier definitions stay immutable.
  versions['athletic-movement'][5] = revision(versions['athletic-movement'][1], 5, 5, 3);
  versions['athletic-movement'][6] = revision(versions['athletic-movement'][1], 6, 6, 4);
  versions['athletic-movement'][6].styles = [style('movement-circuit', 'Movement Circuit'), style('agility-balance', 'Agility & Balance'), style('athletic-conditioning', 'Athletic Conditioning')];
  versions['athletic-movement'][7] = {...revision(versions['athletic-movement'][1], 7, 7, 5),
    requiredEmphasis: 'directional-power', technicalPowerExerciseId: 'kettlebell-swing', playsRampup: true,
    styles: [style('directional-foundations', 'Directional Foundations'), style('loaded-power', 'Loaded Power')]};
  // Strength & Control v2 (#261) keeps v1's styles, structure and feasibility and lets paired sets and controlled
  // circuits of 30+ minutes draw the Generator's bounded supporting route. v1 stays composable and validatable.
  versions['strength-control'][2] = revision(versions['strength-control'][1], 2, 2);
  // v3 (#373) composes formats within Main; old versions retain their published styles.
  versions['strength-control'][3] = revision(versions['strength-control'][1], 3, 3);
  versions['strength-control'][3].styles = [style('mixed-strength', 'Mixed strength'), style('paired-sets', 'Paired sets'), style('controlled-circuits', 'Controlled circuits')];
  // Mobility v2 (#263, #264) pairs reviewed membership v2 with composition v2 (regional emphasis, duration-sensitive
  // coverage, selective repetition). Both versions stay published, composable and validatable.
  versions['mobility-movement-quality'][2] = revision(versions['mobility-movement-quality'][1], 2, 2, 2);
  // Mobility v3 (#272) extends membership and local composition relationships; v1/v2 remain published.
  versions['mobility-movement-quality'][3] = revision(versions['mobility-movement-quality'][1], 3, 3, 3);
  // #398: new composition follows v2; explicit/prepared v1 keeps its original five styles.
  versions['full-body-challenges'][2] = revision(versions['full-body-challenges'][1], 2, 2);
  versions['full-body-challenges'][2].styles = [style('rounds', 'Rounds challenge'), style('emom', 'EMOM challenge'),
    style('ladder', 'Ladder challenge'), style('amrap', 'AMRAP challenge'), style('intervals', 'Timed intervals challenge')];
  // Cardio & Conditioning v2 (#402) keeps v1's identity, styles and feasibility and publishes difficulty-specific
  // eligibility, work/rest patterns, recovery, whole-Main quality floors and same-block variant rules. v1 stays immutable.
  versions['cardio-conditioning'][2] = revision(versions['cardio-conditioning'][1], 2, 2);
  // Default for new standalone and Coach workouts. Athletic v7 requires an explicit emphasis.
  // Explicit requests and
  // stored records keep the version they name; `getDefinition`'s default remains version 1.
  const current = Object.fromEntries(definitions.map(item => [item.id, 1]));
  current['athletic-movement'] = 6;
  current['strength-control'] = 3;
  current['mobility-movement-quality'] = 3;
  current['full-body-challenges'] = 2;
  current['cardio-conditioning'] = 2;
  function freeze(value) {
    Object.values(value).forEach(item => { if (item && typeof item === 'object') freeze(item); });
    return Object.freeze(value);
  }
  root.GarageFitData = root.GarageFitData || {};
  root.GarageFitData.workoutFamilies = freeze(versions);
  root.GarageFitData.workoutFamilyCurrentVersions = freeze(current);
})(typeof window !== 'undefined' ? window : globalThis);
