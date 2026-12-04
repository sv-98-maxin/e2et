import * as fs from 'node:fs';
import * as path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { e2etRoot } from '../daemon/session-meta.js';
import { ensurePrivateDir } from '../daemon/trace.js';
import { linkedPath } from '../path-safety.js';
import { renderReportHtml } from '../shared/report-render.js';
import { DiagnosisInputError, digest, readDiagnosisFile, readNativeDiagnosisReport, parseDiagnosisJson, requireDiagnosis, validateDiagnoses } from './diagnosis-input.js';
export { DiagnosisInputError };

/** 原始文件只读；JSON/HTML 在私有临时目录写全后一次 rename 发布。 */
export function annotateReport(reportFile: string, diagnosisFile: string, env: NodeJS.ProcessEnv) {
  const source = path.resolve(reportFile), { report, bytes } = readNativeDiagnosisReport(source);
  const diagnosis = validateDiagnoses(parseDiagnosisJson(readDiagnosisFile(path.resolve(diagnosisFile), 256 * 1024)), report, env);
  const enhanced = { ...report, cases: report.cases.map(testCase => {
    const records = new Map((testCase.failure_diagnoses ?? []).map(item => [item.failure_event_id ?? '', item]));
    for (const item of diagnosis) if (item.case_id === testCase.id) records.set(item.failure_event_id ?? '', item);
    return records.size ? { ...testCase, failure_diagnoses: [...records.values()] } : testCase;
  }), diagnosis_source: { json: source, sha256: digest(bytes) } };
  const withoutDiagnoses = (cases: typeof report.cases) => cases.map(({ failure_diagnoses: _diagnoses, ...testCase }) => testCase);
  requireDiagnosis(isDeepStrictEqual(withoutDiagnoses(enhanced.cases), withoutDiagnoses(report.cases)), '诊断不能修改原测试事实', 'DIAGNOSIS_FACTS');
  const jsonBytes = Buffer.from(JSON.stringify(enhanced, null, 2));
  const htmlBytes = Buffer.from(renderReportHtml(enhanced));
  const key = digest(Buffer.concat([bytes, Buffer.from('\0'), Buffer.from(JSON.stringify(diagnosis))]));
  const reports = path.join(e2etRoot(env), 'workspace', 'reports'), directory = path.join(reports, 'diagnosis-' + key);
  requireDiagnosis(!linkedPath(directory), '诊断输出目录或父目录是 symlink', 'SYMLINK');
  ensurePrivateDir(reports, true);
  const files = [['report.json', jsonBytes], ['report.html', htmlBytes]] as const;
  if (fs.existsSync(directory)) {
    for (const [name, expected] of files) requireDiagnosis(readDiagnosisFile(path.join(directory, name)).equals(expected), '已有诊断产物不完整或内容已变化', 'REPORT_OUTPUT');
  } else {
    const staging = fs.mkdtempSync(path.join(reports, '.diagnosis-'));
    try {
      for (const [name, content] of files) fs.writeFileSync(path.join(staging, name), content, { mode: 0o600, flag: 'wx' });
      try { fs.renameSync(staging, directory); }
      catch (error) {
        if (!['EEXIST', 'ENOTEMPTY'].includes(String((error as NodeJS.ErrnoException).code))) throw error;
        for (const [name, expected] of files) requireDiagnosis(readDiagnosisFile(path.join(directory, name)).equals(expected), '并发诊断产物不完整', 'REPORT_OUTPUT');
      }
    } catch (error) {
      if (error instanceof DiagnosisInputError) throw error;
      throw new DiagnosisInputError('REPORT_OUTPUT', '增强报告写入失败，原报告保留');
    } finally { fs.rmSync(staging, { recursive: true, force: true }); }
  }
  return { report_dir: directory, json: path.join(directory, 'report.json'), html: path.join(directory, 'report.html'), conclusion: report.result,
    diagnosis_count: enhanced.cases.reduce((sum, testCase) => sum + (testCase.failure_diagnoses?.length ?? 0), 0), original: source };
}
