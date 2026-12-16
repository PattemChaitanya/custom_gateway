import { render, screen, fireEvent } from '@testing-library/react';
import Login from '../pages/Login';
import Register from '../pages/Register';
import { BrowserRouter } from 'react-router-dom';

describe('Client-side validation', () => {
  test('Login shows email and password length errors', async () => {
    render(
      <BrowserRouter>
        <Login />
      </BrowserRouter>
    );

    fireEvent.change(screen.getByPlaceholderText(/email/i), { target: { value: 'bad-email' } });
    fireEvent.change(screen.getByPlaceholderText(/password/i), { target: { value: '123' } });
    fireEvent.click(screen.getByRole('button', { name: /sign in/i }));

    expect(await screen.findByText(/Enter a valid email/i)).toBeTruthy();
    expect(await screen.findByText(/Password must be at least 6 characters/i)).toBeTruthy();
  });

  test('Register shows email, password length and terms errors', async () => {
    render(
      <BrowserRouter>
        <Register />
      </BrowserRouter>
    );

    // invalid email
    fireEvent.change(screen.getByLabelText(/^email/i), { target: { value: 'bad-email' } });
    fireEvent.change(screen.getByLabelText(/^password/i), { target: { value: '123' } });
    fireEvent.change(screen.getByLabelText(/^confirm password/i), { target: { value: '123' } });

    // do not check terms
    fireEvent.click(screen.getByRole('button', { name: /create account/i }));

    expect(await screen.findByText(/Enter a valid email/i)).toBeTruthy();
    expect(await screen.findByText(/At least 8 characters/i)).toBeTruthy();
    expect(await screen.findByText(/Please accept the Terms of Use/i)).toBeTruthy();
  });

  test('Register shows password mismatch error', async () => {
    render(
      <BrowserRouter>
        <Register />
      </BrowserRouter>
    );

    fireEvent.change(screen.getByLabelText(/^password/i), { target: { value: 'password1' } });
    fireEvent.change(screen.getByLabelText(/^confirm password/i), { target: { value: 'password2' } });
    fireEvent.click(screen.getByRole('button', { name: /create account/i }));

    expect(await screen.findByText(/Passwords don't match/i)).toBeTruthy();
  });
});
