// Fake data for local development only. Story 04 adds the first tables and records.
// Never put real names, phone numbers or other personal data here.
if (process.env['NODE_ENV'] === 'production') {
  throw new Error('The seed adds fake data and must not run in production.');
}
console.log('There are no tables to seed yet.');
