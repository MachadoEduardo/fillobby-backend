export function createRateLimitHandler(message) {
  return (req, res) =>
    res.status(429).json({
      success: false,
      error: {
        code: "RATE_LIMIT_EXCEEDED",
        message,
        details: [],
      },
    });
}
