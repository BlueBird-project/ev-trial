import { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import axios from 'axios';
import { API_URL } from '../lib/api';

export default function TailoringQuestion() {
  const { sessionId } = useParams();
  const navigate = useNavigate();
  const [selected, setSelected] = useState<'green' | 'tech' | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit() {
    if (!selected || !sessionId) return;

    setLoading(true);

    try {
      await axios.post(`${API_URL}/sessions/${sessionId}/preference`, {
        userPreference: selected
      });

    
      sessionStorage.setItem('userPreference', selected);
      sessionStorage.setItem('messageShown', selected);

      navigate(`/message/${selected}/${sessionId}`);

    } catch (err) {
      console.error('Error saving preference:', err);
      alert('Error saving preference');
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-green-50 via-blue-50 to-purple-50 px-4 py-12">
      <div className="max-w-2xl mx-auto">
        <div className="text-center mb-10">
          <h1 className="text-4xl font-bold text-gray-900 mb-3">
            What matters most to you?
          </h1>
          <p className="text-gray-600 text-lg">
            Choose the message that resonates with you
          </p>
        </div>

        <div className="space-y-5 mb-8">
          <button
            className={`w-full p-8 rounded-2xl border-2 transition-all text-left flex items-center gap-6 transform hover:scale-102 ${
              selected === 'green'
                ? 'border-green-500 bg-green-50 shadow-xl scale-102'
                : 'border-gray-200 bg-white hover:border-green-300 hover:shadow-lg'
            }`}
            onClick={() => setSelected('green')}
          >
            <span className="text-6xl bg-green-100 p-5 rounded-2xl">🌱</span>
            <div>
              <h3 className="text-2xl font-bold text-gray-900 mb-2">
                Use More Renewable Energy
              </h3>
              <p className="text-gray-600">
                Charge when green energy is abundant
              </p>
            </div>
          </button>

          <button
            className={`w-full p-8 rounded-2xl border-2 transition-all text-left flex items-center gap-6 transform hover:scale-102 ${
              selected === 'tech'
                ? 'border-blue-500 bg-blue-50 shadow-xl scale-102'
                : 'border-gray-200 bg-white hover:border-blue-300 hover:shadow-lg'
            }`}
            onClick={() => setSelected('tech')}
          >
            <span className="text-6xl bg-blue-100 p-5 rounded-2xl">⚡</span>
            <div>
              <h3 className="text-2xl font-bold text-gray-900 mb-2">
                Keep the Grid Stable
              </h3>
              <p className="text-gray-600">
                Charge when the grid is less stressed
              </p>
            </div>
          </button>
        </div>

        <button
          onClick={handleSubmit}
          disabled={!selected || loading}
          className="w-full py-5 bg-gradient-to-r from-green-500 via-blue-500 to-purple-500 text-white rounded-2xl font-bold text-xl hover:from-green-600 hover:via-blue-600 hover:to-purple-600 transition transform hover:scale-105 shadow-xl disabled:opacity-50 disabled:cursor-not-allowed disabled:transform-none"
        >
          {loading ? 'Saving...' : 'Continue →'}
        </button>
      </div>
    </div>
  );
}