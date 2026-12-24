const { writeFileSync } = require('node:fs');
module.exports = {
  createTransport: () => ({
    async sendMail(message) {
      if (message.to !== 'sender@example.test' || message.cc || message.bcc) throw new Error('Unexpected recipient');
      const code = message.text?.match(/\b\d{6}\b/)?.[0];
      if (!code) throw new Error('No six-digit code in plain text');
      writeFileSync(process.env.REVENUE_OUTBOX, code, { mode: 0o600 });
      return { accepted: [message.to], rejected: [] };
    },
  }),
};
