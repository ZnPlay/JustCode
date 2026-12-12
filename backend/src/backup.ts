import { backupPractice, PROJECT_ROOT } from './services/practiceSchema';

// Print the backup path on success and signal failure to scripts with a nonzero exit code.
backupPractice(PROJECT_ROOT).then(file => console.log(`Backup saved to ${file}`)).catch(error => {
    console.error('Backup failed:', error.message);
    process.exitCode = 1;
});
