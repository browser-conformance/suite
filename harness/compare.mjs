function emptyCounts() {
  return {
    passed: 0,
    failed: 0,
    skipped: 0,
    timedOut: 0,
    unsupported: 0,
    missing: 0,
  };
}

export function evaluateControlCheck(armData) {
  const passCase = armData.cases['control/deliberate-fail::CTRL-001'];
  const failCase = armData.cases['control/deliberate-fail::CTRL-002'];
  const skipCase = armData.cases['control/deliberate-fail::CTRL-003'];
  const controlSuite = armData.suites.control;

  const passingControlPassed = passCase?.outcome === 'passed' && passCase?.rawStatus === 'passed';
  const failingControlFailed = failCase?.outcome === 'failed' && failCase?.rawStatus === 'failed';
  const skippedControlSkipped = skipCase?.outcome === 'skipped' && skipCase?.rawStatus === 'skipped';
  const nonZeroExitCode = typeof controlSuite?.exitCode === 'number' && controlSuite.exitCode !== 0;

  const ok =
    passingControlPassed &&
    failingControlFailed &&
    skippedControlSkipped &&
    controlSuite?.exitCode === 1;

  const parts = [
    `CTRL-001=${passCase?.outcome ?? 'missing'}`,
    `CTRL-002=${failCase?.outcome ?? 'missing'}`,
    `CTRL-003=${skipCase?.outcome ?? 'missing'}`,
    `exitCode=${controlSuite?.exitCode ?? 'null'}`,
  ];
  if (skipCase?.skipInference) {
    parts.push(`note=${skipCase.skipInference}`);
  }

  return {
    ok,
    passingControlPassed,
    failingControlFailed,
    skippedControlSkipped,
    nonZeroExitCode,
    details: parts.join('; '),
  };
}

export function buildComparison(manifest, armsMap, referenceArm = 'playwright-upstream') {
  const armIds = Object.keys(armsMap);
  const cases = [];
  const byArm = {};

  for (const armId of armIds) {
    byArm[armId] = {
      upstreamTotal: 0,
      upstreamMatchedReference: 0,
      counts: emptyCounts(),
      upstreamCounts: emptyCounts(),
      controlOk: Boolean(armsMap[armId].controlCheck?.ok),
    };
  }

  let upstreamCases = 0;
  let controlCases = 0;

  for (const specCase of manifest.cases) {
    const isUpstream = specCase.suite !== 'control';
    if (isUpstream) upstreamCases++;
    else controlCases++;

    const refOutcome = armsMap[referenceArm]?.cases[specCase.id]?.outcome ?? specCase.expectedOutcome;
    const outcomes = {};
    const matchesReference = {};

    for (const armId of armIds) {
      const entry = armsMap[armId].cases[specCase.id];
      const outcome = entry?.outcome ?? 'missing';
      outcomes[armId] = outcome;
      const matches = refOutcome === specCase.expectedOutcome && refOutcome !== 'missing' && outcome !== 'missing' && outcome === refOutcome;
      matchesReference[armId] = matches;

      byArm[armId].counts[outcome]++;
      if (isUpstream) {
        byArm[armId].upstreamTotal++;
        byArm[armId].upstreamCounts[outcome]++;
        if (matches) byArm[armId].upstreamMatchedReference++;
      }
    }

    cases.push({
      id: specCase.id,
      suite: specCase.suite,
      category: specCase.category,
      specFile: specCase.specFile,
      title: specCase.title,
      expectedOutcome: specCase.expectedOutcome,
      outcomes,
      matchesReference,
    });
  }

  return {
    cases,
    comparison: {
      referenceArm,
      totalCases: manifest.cases.length,
      upstreamCases,
      controlCases,
      byArm,
    },
  };
}

function outcomeBadge(outcome, caseEntry) {
  if (outcome === 'unsupported' && caseEntry?.unsupportedReason) {
    return `unsupported (${caseEntry.unsupportedReason})`;
  }
  return outcome;
}

export function renderMarkdownReport(summary) {
  const armIds = Object.keys(summary.arms);
  const lines = [];

  lines.push('# Shared Playwright Conformance Smoke-Test Report');
  lines.push('');
  lines.push(`- Generated: \`${summary.generatedAt}\``);
  lines.push(`- Host: \`${summary.host.platform}/${summary.host.arch}\`, Node \`${summary.host.nodeVersion}\``);
  lines.push(
    `- Upstream Playwright: \`${summary.upstreamPlaywright.version}\` (\`${summary.upstreamPlaywright.commit}\`, ${summary.upstreamPlaywright.verifiedFileCount} SHA-256 verified files)`,
  );
  lines.push(
    `- Chromium: \`${summary.execution.chromiumVersion}\` at \`${summary.execution.chromiumExecutable}\``,
  );
  lines.push(
    `- Shared execution settings: \`headless=${summary.execution.headless}\`, \`chromiumSandbox=${summary.execution.chromiumSandbox}\`, \`sharedArgs=${JSON.stringify(summary.execution.sharedArgs)}\`, \`viewport=${summary.execution.viewport.width}x${summary.execution.viewport.height}\`, \`workers=${summary.execution.workers}\`, \`timeoutMs=${summary.execution.timeoutMs}\`, \`retries=${summary.execution.retries}\``,
  );
  lines.push('');
  lines.push('## Arm Summary (Minimal PoC Subset — Not Universal Parity)');
  lines.push('');
  lines.push(
    '| Arm | Release / Commit | Matched valid reference | Passed | Failed | Timed Out | Skipped | Unsupported | Missing | Control Check |',
  );
  lines.push('| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |');

  for (const armId of armIds) {
    const arm = summary.arms[armId];
    const stats = summary.comparison.byArm[armId];
    const u = stats.upstreamCounts;
    lines.push(
      `| \`${armId}\` | \`${arm.releaseTag}\` (\`${arm.commit.slice(0, 10)}\`) | ${stats.upstreamMatchedReference}/${stats.upstreamTotal} | ${u.passed} | ${u.failed} | ${u.timedOut} | ${u.skipped} | ${u.unsupported} | ${u.missing} | ${arm.controlCheck.ok ? 'OK' : 'FAILED'} |`,
    );
  }

  lines.push('');
  lines.push('## Suite Exit Codes & Raw Logs');
  lines.push('');
  lines.push('| Arm | Suite | Exit Code | Expected | Matched | Duration (ms) | Raw Logs |');
  lines.push('| --- | --- | ---: | ---: | --- | ---: | --- |');

  for (const armId of armIds) {
    const arm = summary.arms[armId];
    for (const [suiteName, run] of Object.entries(arm.suites)) {
      lines.push(
        `| \`${armId}\` | \`${suiteName}\` | ${run.exitCode} | ${run.expectedExitCode} | ${run.exitCodeMatched ? 'yes' : 'no'} | ${run.durationMs} | \`${run.stdoutPath}\`, \`${run.stderrPath}\`${run.reportPath ? `, \`${run.reportPath}\`` : ''} |`,
      );
    }
  }

  lines.push('');
  lines.push('## Per-Case Outcomes');
  lines.push('');
  lines.push(`| Case ID | Category | Expected | ${armIds.map((id) => `\`${id}\``).join(' | ')} |`);
  lines.push(`| --- | --- | --- | ${armIds.map(() => '---').join(' | ')} |`);

  for (const item of summary.cases) {
    const cols = armIds.map((armId) => outcomeBadge(item.outcomes[armId], summary.arms[armId].cases[item.id]));
    lines.push(`| \`${item.id}\` | ${item.category} | ${item.expectedOutcome} | ${cols.join(' | ')} |`);
  }

  lines.push('');
  lines.push('## Control Verification');
  lines.push('');
  for (const armId of armIds) {
    const arm = summary.arms[armId];
    lines.push(`- \`${armId}\`: **${arm.controlCheck.ok ? 'OK' : 'FAILED'}** (${arm.controlCheck.details})`);
  }

  lines.push('');
  lines.push('## Non-Passing Case Diagnostics');
  lines.push('');
  for (const armId of armIds) {
    const arm = summary.arms[armId];
    const nonPassing = summary.cases.filter((c) => {
      const res = arm.cases[c.id];
      return res && res.outcome !== c.expectedOutcome;
    });
    if (!nonPassing.length) {
      lines.push(`- \`${armId}\`: all ${summary.cases.length} cases matched expected outcome.`);
      continue;
    }
    lines.push(`### \`${armId}\``);
    lines.push('');
    for (const c of nonPassing) {
      const res = arm.cases[c.id];
      const snippet = (res.error || 'no error output').split(/\r?\n/).slice(0, 3).join(' | ');
      lines.push(
        `- \`${c.id}\` (**${res.outcome}**, raw=\`${res.rawStatus}\`${res.unsupportedReason ? `, reason=\`${res.unsupportedReason}\`` : ''}): ${snippet}`,
      );
    }
    lines.push('');
  }

  return lines.join('\n') + '\n';
}
