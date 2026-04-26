import app from './app.js'

const PORT = process.env.PORT || 4000

app.listen(PORT, () => {
  console.log(`Backend API Server is running on http://localhost:${PORT}`)
  console.log(`MOCK_MODE: ${process.env.MOCK_MODE !== 'false' ? 'enabled' : 'disabled'}`)
})
