FROM python:3.12-slim

WORKDIR /app

RUN useradd --create-home --shell /bin/bash parseruser

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY main.py .

USER parseruser

EXPOSE 8000
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
