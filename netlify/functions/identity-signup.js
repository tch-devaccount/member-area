/**
 * Netlify Identity trigger — runs on every new user signup.
 * Sets trial_start timestamp and assigns the "trial" role.
 * The data function checks this to grant 7-day full access.
 */
exports.handler = async function(event) {
  return {
    statusCode: 200,
    body: JSON.stringify({
      app_metadata: {
        roles: ['trial']
      },
      user_metadata: {
        trial_start: new Date().toISOString()
      }
    })
  };
};
