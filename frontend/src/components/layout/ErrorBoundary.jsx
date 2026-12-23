import { Component } from 'react'
import { TriangleAlert, RotateCcw } from 'lucide-react'

// one broken screen should not blank the whole workspace
export default class ErrorBoundary extends Component {
  state = { error: null }
  static getDerivedStateFromError(error) { return { error } }
  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="ws-empty" role="alert">
        <TriangleAlert size={32} />
        <h3>This screen stopped working</h3>
        <p>{String(this.state.error.message || this.state.error)}</p>
        <button className="btn-explain-file" onClick={() => this.setState({ error: null })}><RotateCcw size={13} /> Try again</button>
      </div>
    )
  }
}
