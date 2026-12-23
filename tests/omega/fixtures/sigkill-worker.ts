import { setup } from './support.js';
import { runIncidentWorkflow, resumeIncidentWorkflow } from '../../../src/omega/workflow.js';
const options = setup(process.argv[2]);
if (process.argv[3] === 'resume') {
  const result = await resumeIncidentWorkflow('run4', options);
  console.log(JSON.stringify(result.recovery));
} else {
  await runIncidentWorkflow({
    ...options,
    async onStageCommitted(stage) {
      await options.onStageCommitted?.(stage);
      if (stage === 'investigate') {
        console.log('COMMITTED');
        await new Promise<void>((resolve) => setTimeout(resolve, 30000));
      }
    },
  });
}
