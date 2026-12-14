import { reportClientCore } from './core.js';
import { reportClientViews } from './views.js';
import { reportClientSteps } from './steps.js';
import { reportClientDetails } from './details.js';
import { reportClientEvidence } from './evidence.js';
import { reportClientActions } from './actions.js';
import { reportClientDiagnoses } from './diagnoses.js';

/** 单片内联脚本；片段顺序固定，共享同一个 IIFE 词法作用域。slice(1) 去掉片段自带的起始换行。 */
export const reportClientScript = reportClientCore + reportClientViews.slice(1) + reportClientSteps.slice(1) + reportClientDetails.slice(1) + reportClientDiagnoses.slice(1) + reportClientEvidence.slice(1) + reportClientActions.slice(1);
